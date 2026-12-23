using System.Diagnostics;
using System.Text;
using Microsoft.Extensions.Configuration;

namespace BSignalR.AppHost;

/// <summary>Describes one resolved <c>blood build</c> invocation.</summary>
public sealed record BloodBuildPlan(
  string Executable,
  IReadOnlyList<string> Arguments,
  string WorkingDirectory,
  string OutputPath,
  bool UsesWindowsStaging,
  string? StagingRoot);

/// <summary>Describes workspace staging and lock/fetch readiness before compiling Blood code.</summary>
public sealed record BloodWorkspaceState(
  string WorkingDirectory,
  bool UsesWindowsStaging,
  bool NeedsLock,
  bool NeedsFetch);

/// <summary>Evaluates server and profile enablement flags from configuration and environment.</summary>
public static class ServerSelection
{
  /// <summary>Checks whether a named server or profile is enabled.</summary>
  public static bool IsEnabled(
    IConfiguration configuration,
    string configurationKey,
    string environmentVariable,
    string token,
    bool defaultValue) =>
    Evaluate(
      configuration[configurationKey],
      Environment.GetEnvironmentVariable(environmentVariable),
      token,
      defaultValue);

  /// <summary>Pure helper evaluating explicit config override, then comma-separated env tokens, then default.</summary>
  public static bool Evaluate(
    string? configuredValue,
    string? environmentValue,
    string token,
    bool defaultValue)
  {
    if (bool.TryParse(configuredValue, out bool explicitValue))
    {
      return explicitValue;
    }

    if (string.IsNullOrWhiteSpace(environmentValue))
    {
      return defaultValue;
    }

    string[] tokens = environmentValue.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
    return tokens.Any(item =>
      string.Equals(item, "all", StringComparison.OrdinalIgnoreCase)
      || string.Equals(item, token, StringComparison.OrdinalIgnoreCase));
  }
}

/// <summary>
/// Cross-OS build helper for compiling Blood harnesses and servers.
/// On Linux and macOS it invokes <c>blood build</c> directly in the repository root.
/// On Windows it incrementally stages the workspace into <c>artifacts-temp/win-ws/</c> and locks
/// there so the committed Linux/macOS <c>package.lock</c> is never modified.
/// </summary>
public static class BloodBuild
{
  static readonly SemaphoreSlim _workspaceGate = new(1, 1);
  static readonly string[] _stagedDirectories = ["pkg", "tests", "examples"];
  static readonly HashSet<string> _skippedDirectories = new(StringComparer.OrdinalIgnoreCase)
  {
    "bin",
    "obj",
    ".blood",
    "node_modules",
    "dist",
    ".git",
    "artifacts-temp"
  };

  /// <summary>The Blood test server workspace symbol entry.</summary>
  public const string BloodTestServerEntry = "blood_test_server.main";

  /// <summary>The Blood test server source file path relative to the repository root.</summary>
  public const string BloodTestServerSourcePath = "tests/blood-test-server/src/main.blood";

  /// <summary>The Blood interop client workspace symbol entry.</summary>
  public const string BloodInteropClientEntry = "blood_interop_client.main";

  /// <summary>The Blood interop client source file path relative to the repository root.</summary>
  public const string BloodInteropClientSourcePath = "tests/blood-interop-client/src/main.blood";

  /// <summary>The Blood perf client workspace symbol entry.</summary>
  public const string BloodPerfEntry = "bsignalr_perf.main";

  /// <summary>The Blood perf client source file path relative to the repository root.</summary>
  public const string BloodPerfSourcePath = "tests/perf/src/main.blood";

  /// <summary>Returns the Windows incremental staging directory path.</summary>
  public static string StagingDirectory(string repositoryRoot) =>
    Path.Combine(repositoryRoot, "artifacts-temp", "win-ws");

  /// <summary>Returns the default output binary path under <c>artifacts-temp/bin/</c>.</summary>
  public static string DefaultOutputPath(string repositoryRoot, string baseName, bool? isWindows = null) =>
    Path.Combine(repositoryRoot, "artifacts-temp", "bin", ResolveExecutableName(baseName, isWindows ?? OperatingSystem.IsWindows()));

  /// <summary>Appends <c>.exe</c> on Windows and leaves bare executable names on POSIX.</summary>
  public static string ResolveExecutableName(string baseName, bool isWindows)
  {
    ArgumentException.ThrowIfNullOrWhiteSpace(baseName);
    if (isWindows && !baseName.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
    {
      return $"{baseName}.exe";
    }

    return baseName;
  }

  /// <summary>Resolves <c>BSIGNALR_BUILD_PROFILE</c> to <c>release</c> (default) or <c>dev</c>.</summary>
  public static string ResolveProfile(string? configuredProfile = null)
  {
    string? raw = configuredProfile ?? Environment.GetEnvironmentVariable("BSIGNALR_BUILD_PROFILE");
    if (string.IsNullOrWhiteSpace(raw))
    {
      return "release";
    }

    string trimmed = raw.Trim().ToLowerInvariant();
    return trimmed is "release" or "dev"
      ? trimmed
      : throw new ArgumentException($"Unsupported Blood build profile '{raw}'. Expected 'release' or 'dev'.", nameof(configuredProfile));
  }

  /// <summary>Creates a deterministic <c>blood build</c> invocation plan for a workspace symbol entry.</summary>
  public static BloodBuildPlan CreatePlan(
    string repositoryRoot,
    string entrySymbol,
    string outputPath,
    string? profile = null,
    bool? isWindows = null)
  {
    ArgumentException.ThrowIfNullOrWhiteSpace(repositoryRoot);
    ArgumentException.ThrowIfNullOrWhiteSpace(entrySymbol);
    ArgumentException.ThrowIfNullOrWhiteSpace(outputPath);

    bool effectiveWindows = isWindows ?? OperatingSystem.IsWindows();
    string effectiveProfile = ResolveProfile(profile);
    string normalizedEntry = entrySymbol.Trim();
    string resolvedOutput = Path.IsPathRooted(outputPath)
      ? outputPath
      : Path.GetFullPath(Path.Combine(repositoryRoot, outputPath));

    string? stagingRoot = effectiveWindows ? StagingDirectory(repositoryRoot) : null;
    string workingDirectory = stagingRoot ?? repositoryRoot;
    string profileFlag = string.Equals(effectiveProfile, "dev", StringComparison.Ordinal) ? "--dev" : "--release";

    return new BloodBuildPlan(
      Executable: "blood",
      Arguments: ["build", normalizedEntry, "-o", resolvedOutput, profileFlag],
      WorkingDirectory: workingDirectory,
      OutputPath: resolvedOutput,
      UsesWindowsStaging: effectiveWindows,
      StagingRoot: stagingRoot);
  }

  /// <summary>
  /// Prepares the workspace for a Blood build: on Windows incrementally stages into
  /// <c>artifacts-temp/win-ws/</c> and detects whether <c>blood pkg lock</c> is needed; on POSIX
  /// checks whether <c>.blood/pkgs</c> is already fetched.
  /// </summary>
  public static BloodWorkspaceState PrepareWorkspace(string repositoryRoot, bool? isWindows = null)
  {
    bool effectiveWindows = isWindows ?? OperatingSystem.IsWindows();
    if (effectiveWindows)
    {
      string stagingRoot = StagingDirectory(repositoryRoot);
      StageWindowsWorkspace(repositoryRoot, stagingRoot);
      bool needsLock = IsStagingLockStale(stagingRoot);
      bool needsFetch = needsLock || !Directory.Exists(Path.Combine(stagingRoot, ".blood", "pkgs"));
      return new BloodWorkspaceState(
        WorkingDirectory: stagingRoot,
        UsesWindowsStaging: true,
        NeedsLock: needsLock,
        NeedsFetch: needsFetch);
    }

    string pkgsDir = Path.Combine(repositoryRoot, ".blood", "pkgs");
    return new BloodWorkspaceState(
      WorkingDirectory: repositoryRoot,
      UsesWindowsStaging: false,
      NeedsLock: false,
      NeedsFetch: !Directory.Exists(pkgsDir));
  }

  /// <summary>
  /// Incrementally copies <c>workspace.blood</c>, <c>pkg/</c>, <c>tests/</c>, and <c>examples/</c>
  /// into <paramref name="stagingRoot"/>, skipping build/cache directories and never touching
  /// <paramref name="repositoryRoot"/>'s <c>package.lock</c>.
  /// </summary>
  public static void StageWindowsWorkspace(string repositoryRoot, string stagingRoot)
  {
    Directory.CreateDirectory(stagingRoot);

    string workspaceSource = Path.Combine(repositoryRoot, "workspace.blood");
    if (File.Exists(workspaceSource))
    {
      CopyIfNewer(workspaceSource, Path.Combine(stagingRoot, "workspace.blood"));
    }

    foreach (string directoryName in _stagedDirectories)
    {
      string sourceDir = Path.Combine(repositoryRoot, directoryName);
      if (Directory.Exists(sourceDir))
      {
        CopyDirectoryIncremental(sourceDir, Path.Combine(stagingRoot, directoryName));
      }
    }
  }

  /// <summary>Returns <c>true</c> if the staged Windows <c>package.lock</c> is missing or older than manifests.</summary>
  public static bool IsStagingLockStale(string stagingRoot)
  {
    string lockPath = Path.Combine(stagingRoot, "package.lock");
    if (!File.Exists(lockPath))
    {
      return true;
    }

    DateTime lockTimeUtc = File.GetLastWriteTimeUtc(lockPath);
    string workspaceManifest = Path.Combine(stagingRoot, "workspace.blood");
    if (File.Exists(workspaceManifest) && File.GetLastWriteTimeUtc(workspaceManifest) > lockTimeUtc)
    {
      return true;
    }

    string pkgDir = Path.Combine(stagingRoot, "pkg");
    if (Directory.Exists(pkgDir))
    {
      foreach (string memberManifest in Directory.EnumerateFiles(pkgDir, "package.blood", SearchOption.AllDirectories))
      {
        if (File.GetLastWriteTimeUtc(memberManifest) > lockTimeUtc)
        {
          return true;
        }
      }
    }

    return false;
  }

  /// <summary>Builds a Blood workspace symbol entry and returns the output executable path.</summary>
  public static async Task<string> BuildAsync(
    string repositoryRoot,
    string entrySymbol,
    string outputPath,
    string? profile = null,
    CancellationToken cancellationToken = default)
  {
    BloodBuildPlan plan = CreatePlan(repositoryRoot, entrySymbol, outputPath, profile);
    string? outputDir = Path.GetDirectoryName(plan.OutputPath);
    if (!string.IsNullOrEmpty(outputDir))
    {
      Directory.CreateDirectory(outputDir);
    }

    await _workspaceGate.WaitAsync(cancellationToken);
    try
    {
      await using FileStream buildLock = await AcquireCrossProcessLockAsync(repositoryRoot, cancellationToken);
      BloodWorkspaceState state = PrepareWorkspace(repositoryRoot, plan.UsesWindowsStaging);
      if (state.NeedsLock)
      {
        await RunCommandAsync(plan.Executable, ["pkg", "lock"], state.WorkingDirectory, cancellationToken);
      }

      if (state.NeedsFetch)
      {
        await RunCommandAsync(plan.Executable, ["pkg", "fetch"], state.WorkingDirectory, cancellationToken);
      }

      await RunCommandAsync(plan.Executable, plan.Arguments, plan.WorkingDirectory, cancellationToken);
      return plan.OutputPath;
    }
    finally
    {
      _workspaceGate.Release();
    }
  }

  static async Task<FileStream> AcquireCrossProcessLockAsync(string repositoryRoot, CancellationToken cancellationToken)
  {
    string lockDir = Path.Combine(repositoryRoot, "artifacts-temp");
    Directory.CreateDirectory(lockDir);
    string lockFile = Path.Combine(lockDir, ".blood-build.lock");

    while (true)
    {
      cancellationToken.ThrowIfCancellationRequested();
      try
      {
        return new FileStream(lockFile, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
      }
      catch (IOException)
      {
        await Task.Delay(TimeSpan.FromMilliseconds(100), cancellationToken);
      }
    }
  }

  static void CopyDirectoryIncremental(string sourceDir, string destinationDir)
  {
    Directory.CreateDirectory(destinationDir);

    foreach (string file in Directory.EnumerateFiles(sourceDir))
    {
      string fileName = Path.GetFileName(file);
      CopyIfNewer(file, Path.Combine(destinationDir, fileName));
    }

    foreach (string subdirectory in Directory.EnumerateDirectories(sourceDir))
    {
      string name = Path.GetFileName(subdirectory);
      if (_skippedDirectories.Contains(name))
      {
        continue;
      }

      CopyDirectoryIncremental(subdirectory, Path.Combine(destinationDir, name));
    }
  }

  static void CopyIfNewer(string sourcePath, string destinationPath)
  {
    FileInfo source = new(sourcePath);
    if (File.Exists(destinationPath))
    {
      FileInfo destination = new(destinationPath);
      if (destination.Length == source.Length && destination.LastWriteTimeUtc >= source.LastWriteTimeUtc)
      {
        return;
      }
    }

    string? parent = Path.GetDirectoryName(destinationPath);
    if (!string.IsNullOrEmpty(parent))
    {
      Directory.CreateDirectory(parent);
    }

    File.Copy(sourcePath, destinationPath, overwrite: true);
    File.SetLastWriteTimeUtc(destinationPath, source.LastWriteTimeUtc);
  }

  static async Task RunCommandAsync(
    string executable,
    IReadOnlyList<string> arguments,
    string workingDirectory,
    CancellationToken cancellationToken)
  {
    ProcessStartInfo startInfo = new(executable)
    {
      WorkingDirectory = workingDirectory,
      UseShellExecute = false,
      CreateNoWindow = true,
      RedirectStandardOutput = true,
      RedirectStandardError = true,
      StandardOutputEncoding = Encoding.UTF8,
      StandardErrorEncoding = Encoding.UTF8
    };
    foreach (string argument in arguments)
    {
      startInfo.ArgumentList.Add(argument);
    }

    startInfo.Environment["NO_COLOR"] = "1";
    startInfo.Environment["FORCE_COLOR"] = "0";

    using Process process = new() { StartInfo = startInfo };
    StringBuilder stdout = new();
    StringBuilder stderr = new();
    process.OutputDataReceived += (_, args) =>
    {
      if (args.Data is not null)
      {
        lock (stdout)
        {
          stdout.AppendLine(args.Data);
        }
      }
    };
    process.ErrorDataReceived += (_, args) =>
    {
      if (args.Data is not null)
      {
        lock (stderr)
        {
          stderr.AppendLine(args.Data);
        }
      }
    };

    if (!process.Start())
    {
      throw new InvalidOperationException($"Failed to start '{executable} {string.Join(' ', arguments)}'.");
    }

    process.BeginOutputReadLine();
    process.BeginErrorReadLine();
    await process.WaitForExitAsync(cancellationToken);

    if (process.ExitCode != 0)
    {
      throw new InvalidOperationException(
        $"Command '{executable} {string.Join(' ', arguments)}' failed in '{workingDirectory}' with exit code {process.ExitCode}.\n{stdout}\n{stderr}");
    }
  }
}
