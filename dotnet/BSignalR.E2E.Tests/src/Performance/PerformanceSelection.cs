namespace BSignalR.E2E.Tests.Performance;

/// <summary>One client→server pairing measured in the Aspire performance comparison.</summary>
/// <param name="Client"><c>dotnet</c> or <c>blood</c>.</param>
/// <param name="Server"><c>dotnet</c> or <c>blood</c>.</param>
public sealed record PerformancePairing(string Client, string Server)
{
  /// <summary>Gets the canonical pairing label (<c>client-&gt;server</c>).</summary>
  public string Id => $"{Client}->{Server}";
}

/// <summary>One workload × protocol row of the <c>Performance</c> category.</summary>
/// <param name="Workload">The workload.</param>
/// <param name="Protocol">The hub protocol.</param>
public sealed record PerformanceRow(string Workload, string Protocol)
{
  /// <summary>Gets the stable row identifier (<c>workload/protocol</c>).</summary>
  public string Id => $"{Workload}/{Protocol}";

  /// <summary>Parses an identifier produced by <see cref="Id"/>.</summary>
  public static PerformanceRow Parse(string id)
  {
    string[] parts = id.Split('/');
    return parts.Length == 2
           && PerformanceSelection.Workloads.Contains(parts[0])
           && PerformanceSelection.Protocols.Contains(parts[1])
      ? new PerformanceRow(parts[0], parts[1])
      : throw new ArgumentException($"Invalid performance row '{id}'.", nameof(id));
  }
}

/// <summary>
/// The workloads and scale selected through <c>BSIGNALR_PERF_WORKLOADS</c> and
/// <c>BSIGNALR_PERF_SCALE</c>. Performance rows run only when workloads are selected
/// explicitly; they are never part of the <c>E2E</c> category.
/// </summary>
/// <param name="SelectedWorkloads">The selected workloads.</param>
/// <param name="Scale">The iteration scale: <c>quick</c> or <c>full</c>.</param>
public sealed record PerformanceSelection(IReadOnlyList<string> SelectedWorkloads, string Scale)
{
  /// <summary>Comma-separated workloads, or <c>all</c>; required to execute benchmarks.</summary>
  public const string WorkloadsVariable = "BSIGNALR_PERF_WORKLOADS";

  /// <summary><c>quick</c> or <c>full</c>; defaults to <c>quick</c>.</summary>
  public const string ScaleVariable = "BSIGNALR_PERF_SCALE";

  /// <summary>Every workload, in run order (identical in Blood and .NET clients).</summary>
  public static readonly IReadOnlyList<string> Workloads =
    ["invoke-latency", "stream-throughput", "send-throughput", "fan-in"];

  /// <summary>Every protocol, in run order.</summary>
  public static readonly IReadOnlyList<string> Protocols = ["json", "messagepack"];

  /// <summary>Every scale.</summary>
  public static readonly IReadOnlyList<string> Scales = ["quick", "full"];

  /// <summary>All four server×client pairings measured per workload and protocol.</summary>
  public static readonly IReadOnlyList<PerformancePairing> Pairings =
  [
    new("dotnet", "dotnet"),
    new("blood", "blood"),
    new("blood", "dotnet"),
    new("dotnet", "blood")
  ];

  /// <summary>Reads the selection from the process environment.</summary>
  public static PerformanceSelection FromEnvironment() =>
    Parse(Environment.GetEnvironmentVariable(WorkloadsVariable), Environment.GetEnvironmentVariable(ScaleVariable));

  /// <summary>
  /// Tries to read the selection from the process environment. Returns <c>null</c> with no error
  /// when <see cref="WorkloadsVariable"/> is unset so non-perf test runs stay no-op.
  /// </summary>
  public static PerformanceSelection? TryFromEnvironment(out string? error)
  {
    string? raw = Environment.GetEnvironmentVariable(WorkloadsVariable);
    if (raw is null)
    {
      error = null;
      return null;
    }

    try
    {
      error = null;
      return Parse(raw, Environment.GetEnvironmentVariable(ScaleVariable));
    }
    catch (ArgumentException exception)
    {
      error = exception.Message;
      return null;
    }
  }

  /// <summary>Parses selector values.</summary>
  public static PerformanceSelection Parse(string? workloads, string? scale)
  {
    if (workloads is null)
    {
      throw new ArgumentException(
        $"{WorkloadsVariable} is not set; the Performance category runs only selected workloads ({string.Join(", ", Workloads)}, or all).",
        nameof(workloads));
    }

    string[] values = workloads.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                               .Select(value => value.ToLowerInvariant())
                               .ToArray();
    if (values.Length == 0)
    {
      throw new ArgumentException($"{WorkloadsVariable} is empty; use a comma list or 'all'.", nameof(workloads));
    }

    string[] unknown = values.Where(value => value != "all" && !Workloads.Contains(value)).ToArray();
    if (unknown.Length > 0)
    {
      throw new ArgumentException(
        $"{WorkloadsVariable} contains unknown value(s) {string.Join(", ", unknown)}; allowed: {string.Join(", ", Workloads)}, all.",
        nameof(workloads));
    }

    string selectedScale = (scale ?? "quick").Trim().ToLowerInvariant();
    if (!Scales.Contains(selectedScale))
    {
      throw new ArgumentException(
        $"{ScaleVariable} is '{scale}'; allowed: {string.Join(", ", Scales)}.",
        nameof(scale));
    }

    IReadOnlyList<string> selected = values.Contains("all")
      ? Workloads
      : Workloads.Where(values.Contains).ToArray();
    return new PerformanceSelection(selected, selectedScale);
  }

  /// <summary>Expands the selection into rows: every selected workload for every protocol.</summary>
  public IReadOnlyList<PerformanceRow> Rows() =>
    [.. SelectedWorkloads.SelectMany(workload => Protocols.Select(protocol => new PerformanceRow(workload, protocol)))];
}
