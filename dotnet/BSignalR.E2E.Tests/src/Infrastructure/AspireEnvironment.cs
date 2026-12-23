using System.Text;
using Aspire.Hosting;
using Aspire.Hosting.ApplicationModel;
using Aspire.Hosting.Testing;
using BSignalR.AppHost;
using Microsoft.Extensions.DependencyInjection;

namespace BSignalR.E2E.Tests.Infrastructure;

/// <summary>
/// Starts <c>BSignalR.AppHost</c> once per test run and exposes dynamic endpoints and the lazily
/// compiled <c>blood-interop-client</c> executable path to every E2E test class.
/// </summary>
public sealed class AspireEnvironment : IAsyncLifetime, IDisposable
{
  public const string ServiceResource = "signalr-test-service";
  public const string BloodServiceResource = "blood-test-server";
  public const string ProxyResource = "test-proxy";
  public const string BloodBuildResource = "blood-test-server-build";

  static readonly TimeSpan _startupTimeout = TimeSpan.FromMinutes(15);

  readonly SemaphoreSlim _gate = new(1, 1);
  readonly SemaphoreSlim _clientBuildGate = new(1, 1);
  DistributedApplication? _app;
  bool _bloodServerEnabled;
  bool _proxyEnabled;
  string? _bloodInteropClientPath;
  Exception? _startupFailure;

  public string RepositoryRoot { get; } = RepositoryLayout.FindRoot(AppContext.BaseDirectory);

  public DistributedApplication App =>
    _app ?? throw new InvalidOperationException("The AppHost has not been started.");

  public bool BloodServerEnabled => _app is not null && _bloodServerEnabled;

  public bool ProxyEnabled => _app is not null && _proxyEnabled;

  public Uri DotnetServerUrl => App.GetEndpoint(ServiceResource, "http");

  public Uri BloodServerUrl =>
    BloodServerEnabled
      ? App.GetEndpoint(BloodServiceResource, "http")
      : throw new InvalidOperationException("The AppHost was started without blood-test-server.");

  public Uri ProxyUrl =>
    ProxyEnabled
      ? App.GetEndpoint(ProxyResource, "http")
      : throw new InvalidOperationException("The AppHost was started without test-proxy.");

  public string ProxyPassword { get; } = Guid.NewGuid().ToString("N");

  /// <summary>
  /// Returns the compiled <c>blood-interop-client</c> binary path once built via
  /// <see cref="GetBloodInteropClientPathAsync"/>.
  /// </summary>
  public string BloodInteropClientPath =>
    _bloodInteropClientPath
    ?? throw new InvalidOperationException("Call GetBloodInteropClientPathAsync() before reading BloodInteropClientPath.");

  public async Task<string> GetBloodInteropClientPathAsync(CancellationToken cancellationToken = default)
  {
    await _clientBuildGate.WaitAsync(cancellationToken);
    try
    {
      if (_bloodInteropClientPath is not null && File.Exists(_bloodInteropClientPath))
      {
        return _bloodInteropClientPath;
      }

      string sourcePath = Path.Combine(RepositoryRoot, BloodBuild.BloodInteropClientSourcePath.Replace('/', Path.DirectorySeparatorChar));
      if (!File.Exists(sourcePath))
      {
        throw new FileNotFoundException(
          $"Blood interop client entry not found at '{BloodBuild.BloodInteropClientSourcePath}'.",
          sourcePath);
      }

      string outputPath = BloodBuild.DefaultOutputPath(RepositoryRoot, "blood-interop-client");
      _bloodInteropClientPath = await BloodBuild.BuildAsync(
        RepositoryRoot,
        BloodBuild.BloodInteropClientEntry,
        outputPath,
        cancellationToken: cancellationToken);
      return _bloodInteropClientPath;
    }
    finally
    {
      _clientBuildGate.Release();
    }
  }

  public async Task EnsureStartedAsync(
    bool requireBloodServer = true,
    bool requireProxy = false,
    CancellationToken cancellationToken = default)
  {
    await _gate.WaitAsync(cancellationToken);
    if (_startupFailure is not null)
    {
      _gate.Release();
      throw new InvalidOperationException("The AppHost failed to start earlier in this run.", _startupFailure);
    }

    try
    {
      bool enableBlood = ResolveBloodServerFlag(requireBloodServer);
      if (_app is not null
          && (_bloodServerEnabled || !enableBlood)
          && (_proxyEnabled || !requireProxy))
      {
        return;
      }

      await StopAsync();
      using CancellationTokenSource startup = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
      startup.CancelAfter(_startupTimeout);

      List<string> args =
      [
        $"--Servers:Blood={enableBlood}",
        $"--Servers:Proxy={requireProxy}"
      ];
      if (requireProxy)
      {
        args.Add($"--Parameters:test-proxy-password={ProxyPassword}");
      }

      IDistributedApplicationTestingBuilder builder = await DistributedApplicationTestingBuilder
        .CreateAsync<Projects.BSignalR_AppHost>([.. args], startup.Token);
      builder.Configuration["DcpPublisher:WaitForResourceCleanup"] = "false";
      DistributedApplication app = await builder.BuildAsync(startup.Token);
      _app = app;
      _bloodServerEnabled = enableBlood;
      _proxyEnabled = requireProxy;
      await app.StartAsync(startup.Token);

      await WaitForHealthyAsync(ServiceResource, startup.Token);
      if (requireProxy)
      {
        await WaitForHealthyAsync(ProxyResource, startup.Token);
      }

      if (enableBlood)
      {
        DistributedApplicationModel model = app.Services.GetRequiredService<DistributedApplicationModel>();
        if (model.Resources.Any(resource => string.Equals(resource.Name, "blood-pkg-lock", StringComparison.Ordinal)))
        {
          await WaitForSuccessfulCompletionAsync("blood-pkg-lock", startup.Token);
        }

        if (model.Resources.Any(resource => string.Equals(resource.Name, "blood-pkg-fetch", StringComparison.Ordinal)))
        {
          await WaitForSuccessfulCompletionAsync("blood-pkg-fetch", startup.Token);
        }

        await WaitForSuccessfulCompletionAsync(BloodBuildResource, startup.Token);
        await WaitForHealthyAsync(BloodServiceResource, startup.Token);
      }
    }
    catch (Exception exception)
    {
      _startupFailure = exception;
      await StopAsync();
      throw;
    }
    finally
    {
      _gate.Release();
    }
  }

  public static async Task ResetAsync(Uri baseUrl, CancellationToken cancellationToken = default)
  {
    using HttpClient client = new() { Timeout = TimeSpan.FromSeconds(30) };
    using HttpResponseMessage response = await client.PostAsync(new Uri(baseUrl, "/e2e/reset"), content: null, cancellationToken);
    response.EnsureSuccessStatusCode();
  }

  public async Task WaitForHealthyAsync(string resource, CancellationToken cancellationToken)
  {
    using CancellationTokenSource race = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
    Task healthy = App.ResourceNotifications.WaitForResourceHealthyAsync(resource, race.Token);
    Task<ResourceEvent> stopped = App.ResourceNotifications.WaitForResourceAsync(
      resource,
      resourceEvent => KnownResourceStates.TerminalStates.Contains(resourceEvent.Snapshot.State?.Text),
      race.Token);
    Task first = await Task.WhenAny(healthy, stopped);
    await race.CancelAsync();
    if (first == stopped && stopped.IsCompletedSuccessfully)
    {
      CustomResourceSnapshot snapshot = stopped.Result.Snapshot;
      throw new InvalidOperationException(
        $"Resource {resource} stopped in state {snapshot.State?.Text} with exit code {snapshot.ExitCode} before becoming healthy.\n{Redaction.SafeTail(await ResourceLogsAsync(resource))}");
    }

    await healthy;
  }

  public async Task WaitForSuccessfulCompletionAsync(string resource, CancellationToken cancellationToken)
  {
    ResourceEvent terminal = await App.ResourceNotifications.WaitForResourceAsync(
      resource,
      resourceEvent => KnownResourceStates.TerminalStates.Contains(resourceEvent.Snapshot.State?.Text),
      cancellationToken);
    if (terminal.Snapshot.ExitCode != 0)
    {
      string logs = Redaction.SafeTail(await ResourceLogsAsync(resource));
      throw new InvalidOperationException(
        $"Resource {resource} ended in state {terminal.Snapshot.State?.Text} with exit code {terminal.Snapshot.ExitCode}.\n{logs}");
    }
  }

  public async Task<string> ResourceLogsAsync(string resource)
  {
    if (_app is null)
    {
      return string.Empty;
    }

    ResourceLoggerService logger = _app.Services.GetRequiredService<ResourceLoggerService>();
    StringBuilder logs = new();
    using CancellationTokenSource bound = new(TimeSpan.FromSeconds(10));
    try
    {
      await foreach (IReadOnlyList<LogLine> entries in logger.GetAllAsync(resource).WithCancellation(bound.Token))
      {
        foreach (LogLine entry in entries)
        {
          logs.AppendLine(entry.Content);
        }
      }
    }
    catch (OperationCanceledException)
    {
      logs.AppendLine("[log collection timed out]");
    }

    return logs.ToString();
  }

  static bool ResolveBloodServerFlag(bool requireBloodServer)
  {
    string? explicitStart = Environment.GetEnvironmentVariable("BSIGNALR_E2E_START_BLOOD_SERVER");
    if (bool.TryParse(explicitStart, out bool parsed))
    {
      return parsed;
    }

    return ServerSelection.Evaluate(null, Environment.GetEnvironmentVariable("BSIGNALR_E2E_SERVERS"), "blood", requireBloodServer);
  }

  public Task InitializeAsync() => Task.CompletedTask;

  public async Task DisposeAsync() => await StopAsync();

  public void Dispose()
  {
    _gate.Dispose();
    _clientBuildGate.Dispose();
  }

  async Task StopAsync()
  {
    DistributedApplication? app = _app;
    _app = null;
    _bloodServerEnabled = false;
    _proxyEnabled = false;
    if (app is null)
    {
      return;
    }

    using CancellationTokenSource stop = new(TimeSpan.FromMinutes(1));
    try
    {
      await app.StopAsync(stop.Token);
    }
    finally
    {
      await app.DisposeAsync();
    }
  }
}

/// <summary>Shared xUnit collection fixture holding one <see cref="AspireEnvironment"/> instance.</summary>
[CollectionDefinition(Name)]
public sealed class AspireTestGroup : ICollectionFixture<AspireEnvironment>
{
  public const string Name = "aspire";
}
