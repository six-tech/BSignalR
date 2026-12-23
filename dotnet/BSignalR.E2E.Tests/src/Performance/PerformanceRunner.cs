using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using BSignalR.AppHost;
using BSignalR.E2E.Tests.Infrastructure;

namespace BSignalR.E2E.Tests.Performance;

/// <summary>The machine and toolchains measured during a performance run.</summary>
public sealed record PerformanceEnvironment(
  string Os,
  string Architecture,
  int ProcessorCount,
  string DotNet,
  string Blood,
  string Commit);

/// <summary>One client→server pairing's median result for one workload and protocol.</summary>
public sealed record PerformanceResult(
  string Pairing,
  string Client,
  string Server,
  string Protocol,
  string Workload,
  string Scale,
  string BuildProfile,
  IReadOnlyDictionary<string, double> Metrics,
  IReadOnlyList<IReadOnlyDictionary<string, double>> Rounds,
  PerformanceEnvironment Environment);

/// <summary>
/// Runs one workload × protocol across all four server×client pairings (<c>dotnet-&gt;dotnet</c>,
/// <c>blood-&gt;blood</c>, <c>blood-&gt;dotnet</c>, <c>dotnet-&gt;blood</c>) through Aspire:
/// three interleaved rounds with rotated order, taking the median of every metric per pairing.
/// </summary>
public static class PerformanceRunner
{
  /// <summary>The Blood client/server token.</summary>
  public const string Blood = "blood";

  /// <summary>The official .NET client/server token.</summary>
  public const string DotNet = "dotnet";

  /// <summary>Interleaved rounds per pairing and row.</summary>
  public const int Rounds = 3;

  /// <summary>
  /// The metrics every client must report per workload. All metrics must be finite and strictly
  /// positive except <c>cpu_us_per_op</c>, which may be zero on fast Windows bursts smaller than
  /// the OS CPU-time clock quantum (~15.625 ms).
  /// </summary>
  public static readonly IReadOnlyDictionary<string, string[]> ExpectedMetrics = new Dictionary<string, string[]>
  {
    ["invoke-latency"] = ["calls", "p50_us", "p99_us", "max_us", "warmup_calls", "warmup_ms", "cpu_us_per_op"],
    ["stream-throughput"] = ["items", "elapsed_ms", "items_per_second", "warmup_items", "warmup_ms", "cpu_us_per_op"],
    ["send-throughput"] = ["sends", "elapsed_ms", "sends_per_second", "warmup_sends", "warmup_ms", "cpu_us_per_op"],
    ["fan-in"] = ["clients", "calls", "elapsed_ms", "calls_per_second", "warmup_calls", "warmup_ms", "cpu_us_per_op"]
  };

  /// <summary>Runs every interleaved round of <paramref name="row"/> across all 4 pairings.</summary>
  public static async Task<IReadOnlyList<PerformanceResult>> RunAsync(
    AspireEnvironment environment,
    PerformanceRow row,
    string scale,
    CancellationToken cancellationToken)
  {
    await environment.EnsureStartedAsync(requireBloodServer: true, requireProxy: false, cancellationToken);
    string bloodPerf = await PerformanceBinaries.BloodAsync(environment.RepositoryRoot, cancellationToken);
    string reference = await PerformanceBinaries.ReferenceAsync(environment.RepositoryRoot, cancellationToken);
    PerformanceEnvironment machine = await PerformanceBinaries.EnvironmentAsync(environment.RepositoryRoot);
    string[] arguments = [row.Workload, "--protocol", row.Protocol, "--scale", scale];

    string dotnetUrl = environment.DotnetServerUrl.GetLeftPart(UriPartial.Authority);
    string bloodUrl = environment.BloodServerUrl.GetLeftPart(UriPartial.Authority);

    Dictionary<string, ProcessCommand> commands = new(StringComparer.Ordinal);
    foreach (PerformancePairing pairing in PerformanceSelection.Pairings)
    {
      Dictionary<string, string> variables = new(StringComparer.Ordinal)
      {
        ["BSIGNALR_E2E_SERVICE_URL"] = pairing.Server == Blood ? bloodUrl : dotnetUrl
      };
      commands[pairing.Id] = pairing.Client == Blood
        ? new ProcessCommand(bloodPerf, arguments, environment.RepositoryRoot)
        {
          Environment = variables,
          IsolateFromProxy = true
        }
        : new ProcessCommand("dotnet", [reference, .. arguments], environment.RepositoryRoot)
        {
          Environment = variables,
          IsolateFromProxy = true
        };
    }

    TimeSpan bound = scale == "full" ? TimeSpan.FromMinutes(10) : TimeSpan.FromMinutes(2);
    Dictionary<string, List<IReadOnlyDictionary<string, double>>> rounds =
      PerformanceSelection.Pairings.ToDictionary(pairing => pairing.Id, _ => new List<IReadOnlyDictionary<string, double>>(), StringComparer.Ordinal);
    Dictionary<string, string> profiles = new(StringComparer.Ordinal);

    int pairingCount = PerformanceSelection.Pairings.Count;
    for (int round = 0; round < Rounds; round++)
    {
      for (int offset = 0; offset < pairingCount; offset++)
      {
        PerformancePairing pairing = PerformanceSelection.Pairings[(round + offset) % pairingCount];
        (IReadOnlyDictionary<string, double> metrics, string profile) = await RunOnceAsync(
          environment,
          commands[pairing.Id],
          pairing,
          row,
          scale,
          bound,
          cancellationToken);
        rounds[pairing.Id].Add(metrics);
        profiles[pairing.Id] = profile;
      }
    }

    return
    [
      .. PerformanceSelection.Pairings.Select(pairing => new PerformanceResult(
        pairing.Id,
        pairing.Client,
        pairing.Server,
        row.Protocol,
        row.Workload,
        scale,
        profiles[pairing.Id],
        Median(rounds[pairing.Id]),
        rounds[pairing.Id],
        machine))
    ];
  }

  /// <summary>Computes the median of every metric across the collected rounds.</summary>
  public static IReadOnlyDictionary<string, double> Median(IReadOnlyList<IReadOnlyDictionary<string, double>> rounds)
  {
    Dictionary<string, double> medians = new(StringComparer.Ordinal);
    foreach (string metric in rounds[0].Keys)
    {
      double[] values = [.. rounds.Select(round => round[metric]).Order()];
      int middle = values.Length / 2;
      medians[metric] = values.Length % 2 == 1 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
    }

    return medians;
  }

  /// <summary>Returns whether a reported metric value satisfies its validity bound.</summary>
  public static bool IsValidMetric(string metric, double value) =>
    double.IsFinite(value) && (string.Equals(metric, "cpu_us_per_op", StringComparison.Ordinal) ? value >= 0 : value > 0);

  /// <summary>Parses and validates one client's single-line JSON output.</summary>
  public static (IReadOnlyDictionary<string, double> Metrics, string BuildProfile) ParseResult(
    string output,
    string client,
    PerformanceRow row,
    string scale)
  {
    string line = output.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                        .LastOrDefault(candidate => candidate.StartsWith('{'))
                  ?? throw new InvalidOperationException($"{client} printed no result line.");
    using JsonDocument document = JsonDocument.Parse(line);
    JsonElement root = document.RootElement;
    foreach ((string property, string expected) in new[]
             {
               ("client", client), ("protocol", row.Protocol), ("workload", row.Workload), ("scale", scale)
             })
    {
      string? actual = root.GetProperty(property).GetString();
      if (actual != expected)
      {
        throw new InvalidOperationException($"{client} reported {property} '{actual}' instead of '{expected}'.");
      }
    }

    Dictionary<string, double> metrics = new(StringComparer.Ordinal);
    foreach (JsonProperty metric in root.GetProperty("metrics").EnumerateObject())
    {
      metrics[metric.Name] = metric.Value.GetDouble();
    }

    string[] invalid = [.. ExpectedMetrics[row.Workload].Where(metric => !metrics.TryGetValue(metric, out double value) || !IsValidMetric(metric, value))];
    if (invalid.Length > 0)
    {
      throw new InvalidOperationException($"{client} reported invalid {string.Join(", ", invalid)} for {row.Id}.");
    }

    return (metrics, root.GetProperty("build_profile").GetString() ?? string.Empty);
  }

  static async Task<(IReadOnlyDictionary<string, double> Metrics, string BuildProfile)> RunOnceAsync(
    AspireEnvironment environment,
    ProcessCommand command,
    PerformancePairing pairing,
    PerformanceRow row,
    string scale,
    TimeSpan bound,
    CancellationToken cancellationToken)
  {
    ProcessResult result = await ProcessRunner.RunAsync(command, bound, cancellationToken);
    string failure = result.TimedOut
      ? $"exceeded its {bound.TotalMinutes:0}-minute bound"
      : result.ExitCode != 0
        ? $"failed with exit code {result.ExitCode}"
        : string.Empty;
    if (failure.Length == 0)
    {
      try
      {
        (IReadOnlyDictionary<string, double> metrics, string profile) = ParseResult(result.StandardOutput, pairing.Client, row, scale);
        return profile == "release"
          ? (metrics, profile)
          : throw new InvalidOperationException($"{pairing.Id} reported build profile '{profile}'; only release builds are measured.");
      }
      catch (Exception exception) when (exception is InvalidOperationException or JsonException or KeyNotFoundException)
      {
        failure = exception.Message;
      }
    }

    string message = $"perf {row.Id} ({pairing.Id}) {failure}";
    string diagnosticsDir = Path.Combine(environment.RepositoryRoot, "artifacts-temp", "perf", "diagnostics");
    Directory.CreateDirectory(diagnosticsDir);
    string safeName = $"perf-{row.Workload}-{row.Protocol}-{pairing.Client}-to-{pairing.Server}.log";
    string diagnosticsPath = Path.Combine(diagnosticsDir, safeName);
    await File.WriteAllTextAsync(
      diagnosticsPath,
      $"{message}\nCommand: {command.Display}\n{Redaction.Redact(result.CombinedOutput)}",
      cancellationToken);
    throw new InvalidOperationException(
      $"{message}. Diagnostics: {diagnosticsPath}\n{Redaction.SafeTail(result.CombinedOutput, 8000)}");
  }
}

/// <summary>Builds the release Blood <c>bsignalr-perf</c> binary and .NET reference once per run.</summary>
public static class PerformanceBinaries
{
  static readonly SemaphoreSlim _gate = new(1, 1);
  static string? _blood;
  static string? _reference;
  static PerformanceEnvironment? _environment;

  /// <summary>The .NET reference project, relative to the repository root.</summary>
  public const string ReferenceProject = "dotnet/BSignalR.PerfReference/BSignalR.PerfReference.csproj";

  /// <summary>Builds (once) and returns the release Blood <c>bsignalr-perf</c> executable path.</summary>
  public static async Task<string> BloodAsync(string repositoryRoot, CancellationToken cancellationToken)
  {
    await _gate.WaitAsync(cancellationToken);
    try
    {
      if (_blood is not null && File.Exists(_blood))
      {
        return _blood;
      }

      string output = BloodBuild.DefaultOutputPath(repositoryRoot, "bsignalr-perf");
      _blood = await BloodBuild.BuildAsync(
        repositoryRoot,
        BloodBuild.BloodPerfEntry,
        output,
        profile: "release",
        cancellationToken: cancellationToken);
      return _blood;
    }
    finally
    {
      _gate.Release();
    }
  }

  /// <summary>Builds (once) the release .NET reference and returns its assembly path.</summary>
  public static async Task<string> ReferenceAsync(string repositoryRoot, CancellationToken cancellationToken)
  {
    await _gate.WaitAsync(cancellationToken);
    try
    {
      string output = Path.Combine(repositoryRoot, "artifacts-temp", "perf", "reference");
      string assembly = Path.Combine(output, "BSignalR.PerfReference.dll");
      if (_reference is not null && File.Exists(_reference))
      {
        return _reference;
      }

      ProcessCommand build = new(
        "dotnet",
        ["build", Path.Combine(repositoryRoot, ReferenceProject), "-c", "Release", "-o", output, "--nologo"],
        repositoryRoot);
      ProcessResult result = await ProcessRunner.RunAsync(build, TimeSpan.FromMinutes(10), cancellationToken);
      if (!result.Succeeded || !File.Exists(assembly))
      {
        throw new InvalidOperationException(
          $"{build.Display} failed with exit code {result.ExitCode}:\n{Redaction.SafeTail(result.CombinedOutput)}");
      }

      _reference = assembly;
      return _reference;
    }
    finally
    {
      _gate.Release();
    }
  }

  /// <summary>Describes (once) the machine and toolchains of this run.</summary>
  public static async Task<PerformanceEnvironment> EnvironmentAsync(string repositoryRoot)
  {
    if (_environment is not null)
    {
      return _environment;
    }

    async Task<string> FirstLine(string program, params string[] arguments)
    {
      ProcessResult result = await ProcessRunner.RunAsync(
        new ProcessCommand(program, arguments, repositoryRoot),
        TimeSpan.FromSeconds(60));
      return result.Succeeded
        ? result.StandardOutput.Split('\n', StringSplitOptions.TrimEntries).FirstOrDefault() ?? string.Empty
        : "unknown";
    }

    string commit = await FirstLine("git", "rev-parse", "HEAD");
    string status = await FirstLine("git", "status", "--porcelain", "--untracked-files=no");
    _environment = new PerformanceEnvironment(
      RuntimeInformation.OSDescription,
      RuntimeInformation.ProcessArchitecture.ToString(),
      Environment.ProcessorCount,
      RuntimeInformation.FrameworkDescription,
      await FirstLine("blood", "--version"),
      status.Length > 0 ? $"{commit}-dirty" : commit);
    return _environment;
  }
}

/// <summary>
/// Writes structured JSON (<c>artifacts-temp/perf/comparison-&lt;scale&gt;.json</c>) and a Markdown
/// comparison table (<c>artifacts-temp/perf/comparison-&lt;scale&gt;.md</c>), updating both after
/// every completed workload × protocol row.
/// </summary>
public static class PerformanceRunFile
{
  static readonly SemaphoreSlim _gate = new(1, 1);
  static readonly List<PerformanceResult> _results = [];

  static readonly JsonSerializerOptions _json = new()
  {
    WriteIndented = true,
    PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
  };

  /// <summary>Gets the report directory.</summary>
  public static string Directory(string repositoryRoot) => Path.Combine(repositoryRoot, "artifacts-temp", "perf");

  /// <summary>Adds a row's results and rewrites both comparison files, returning the Markdown table.</summary>
  public static async Task<string> AddAsync(
    string repositoryRoot,
    string scale,
    IReadOnlyList<PerformanceResult> results)
  {
    await _gate.WaitAsync();
    try
    {
      _results.RemoveAll(existing => results.Any(result =>
        result.Scale == existing.Scale
        && result.Pairing == existing.Pairing
        && result.Protocol == existing.Protocol
        && result.Workload == existing.Workload));
      _results.AddRange(results);

      PerformanceResult[] scaleResults = [.. _results.Where(result => result.Scale == scale)];
      string directory = Directory(repositoryRoot);
      System.IO.Directory.CreateDirectory(directory);
      string jsonPath = Path.Combine(directory, $"comparison-{scale}.json");
      string markdownPath = Path.Combine(directory, $"comparison-{scale}.md");

      var report = new
      {
        SchemaVersion = 2,
        Scale = scale,
        Rounds = PerformanceRunner.Rounds,
        Results = scaleResults
      };
      await File.WriteAllTextAsync(jsonPath, JsonSerializer.Serialize(report, _json));

      string markdown = FormatMarkdown(scale, scaleResults);
      await File.WriteAllTextAsync(markdownPath, markdown);
      return markdown;
    }
    finally
    {
      _gate.Release();
    }
  }

  /// <summary>Formats a Markdown comparison table across all recorded pairings.</summary>
  public static string FormatMarkdown(string scale, IReadOnlyList<PerformanceResult> results)
  {
    StringBuilder sb = new();
    sb.AppendLine(CultureInfo.InvariantCulture, $"# BSignalR Performance Comparison ({scale}, {PerformanceRunner.Rounds} interleaved rounds, median)");
    sb.AppendLine();
    if (results.Count > 0)
    {
      PerformanceEnvironment env = results[0].Environment;
      sb.AppendLine(CultureInfo.InvariantCulture, $"- OS: {env.Os} ({env.Architecture}, {env.ProcessorCount} cores)");
      sb.AppendLine(CultureInfo.InvariantCulture, $"- .NET: {env.DotNet}");
      sb.AppendLine(CultureInfo.InvariantCulture, $"- Blood: {env.Blood}");
      sb.AppendLine(CultureInfo.InvariantCulture, $"- Commit: `{env.Commit}`");
      sb.AppendLine();
    }

    sb.AppendLine("| Workload | Protocol | Pairing | Primary Metric | Value | Secondary | CPU us/op |");
    sb.AppendLine("| --- | --- | --- | --- | ---: | --- | ---: |");
    foreach (PerformanceResult result in results
               .OrderBy(r => r.Workload, StringComparer.Ordinal)
               .ThenBy(r => r.Protocol, StringComparer.Ordinal)
               .ThenBy(r => r.Pairing, StringComparer.Ordinal))
    {
      (string primaryName, string primaryValue, string secondary) = SummarizeMetrics(result);
      double cpu = result.Metrics.GetValueOrDefault("cpu_us_per_op");
      sb.AppendLine(CultureInfo.InvariantCulture,
        $"| `{result.Workload}` | `{result.Protocol}` | `{result.Pairing}` | {primaryName} | {primaryValue} | {secondary} | {cpu:F3} |");
    }

    return sb.ToString();
  }

  static (string PrimaryName, string PrimaryValue, string Secondary) SummarizeMetrics(PerformanceResult result) =>
    result.Workload switch
    {
      "invoke-latency" => (
        "p50 (us)",
        result.Metrics.GetValueOrDefault("p50_us").ToString("F2", CultureInfo.InvariantCulture),
        string.Create(CultureInfo.InvariantCulture, $"p99={result.Metrics.GetValueOrDefault("p99_us"):F2}us, max={result.Metrics.GetValueOrDefault("max_us"):F2}us")),
      "stream-throughput" => (
        "items/sec",
        result.Metrics.GetValueOrDefault("items_per_second").ToString("F1", CultureInfo.InvariantCulture),
        string.Create(CultureInfo.InvariantCulture, $"elapsed={result.Metrics.GetValueOrDefault("elapsed_ms"):F2}ms")),
      "send-throughput" => (
        "sends/sec",
        result.Metrics.GetValueOrDefault("sends_per_second").ToString("F1", CultureInfo.InvariantCulture),
        string.Create(CultureInfo.InvariantCulture, $"elapsed={result.Metrics.GetValueOrDefault("elapsed_ms"):F2}ms")),
      "fan-in" => (
        "calls/sec",
        result.Metrics.GetValueOrDefault("calls_per_second").ToString("F1", CultureInfo.InvariantCulture),
        string.Create(CultureInfo.InvariantCulture, $"elapsed={result.Metrics.GetValueOrDefault("elapsed_ms"):F2}ms, clients={result.Metrics.GetValueOrDefault("clients"):F0}")),
      _ => ("n/a", "0", string.Empty)
    };
}
