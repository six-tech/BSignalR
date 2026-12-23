using BSignalR.E2E.Tests.Infrastructure;

namespace BSignalR.E2E.Tests.Scenarios;

/// <summary>Shared runner invoking the compiled <c>blood-interop-client</c> CLI.</summary>
static class BloodInteropRunner
{
  public static async Task RunAsync(
    AspireEnvironment environment,
    Uri baseUrl,
    string transport,
    string protocol,
    string scenario,
    CancellationToken cancellationToken = default)
  {
    await AspireEnvironment.ResetAsync(baseUrl, cancellationToken);
    string clientPath = await environment.GetBloodInteropClientPathAsync(cancellationToken);
    string authority = baseUrl.GetLeftPart(UriPartial.Authority);

    ProcessCommand command = new(
      clientPath,
      [
        "--url", authority,
        "--transport", transport,
        "--protocol", protocol,
        "--scenario", scenario
      ],
      environment.RepositoryRoot)
    {
      IsolateFromProxy = true
    };

    ProcessResult result = await ProcessRunner.RunAsync(command, TimeSpan.FromSeconds(60), cancellationToken);
    Assert.True(
      result.Succeeded,
      $"blood-interop-client failed for scenario='{scenario}', transport='{transport}', protocol='{protocol}' against {authority} (exit {result.ExitCode}, timedOut={result.TimedOut}):\n{Redaction.SafeTail(result.CombinedOutput)}");
  }
}
