using BSignalR.E2E.Tests.Infrastructure;

namespace BSignalR.E2E.Tests.Scenarios;

/// <summary>
/// Runs the compiled <c>blood-interop-client</c> against <c>BSignalR.TestService</c>
/// orchestrated by Aspire across WebSockets, SSE, Long Polling, stateful reconnect, auth, and redirect.
/// </summary>
[Collection(AspireTestGroup.Name)]
public sealed class BloodClientToDotNetServerTests(AspireEnvironment environment)
{
  [Theory]
  [Trait("Category", "E2E")]
  [InlineData("json", "core")]
  [InlineData("json", "groups")]
  [InlineData("json", "streaming")]
  [InlineData("json", "upload")]
  [InlineData("json", "client-result")]
  [InlineData("json", "skipNegotiation")]
  [InlineData("messagepack", "core")]
  [InlineData("messagepack", "groups")]
  [InlineData("messagepack", "streaming")]
  [InlineData("messagepack", "upload")]
  [InlineData("messagepack", "client-result")]
  [InlineData("messagepack", "skipNegotiation")]
  public async Task WebSocketsScenarios(string protocol, string scenario)
  {
    await environment.EnsureStartedAsync(requireBloodServer: false);
    await BloodInteropRunner.RunAsync(environment, environment.DotnetServerUrl, "websockets", protocol, scenario);
  }

  [Theory]
  [Trait("Category", "E2E")]
  [InlineData("core")]
  [InlineData("streaming")]
  public async Task ServerSentEventsJsonScenarios(string scenario)
  {
    await environment.EnsureStartedAsync(requireBloodServer: false);
    await BloodInteropRunner.RunAsync(environment, environment.DotnetServerUrl, "sse", "json", scenario);
  }

  [Theory]
  [Trait("Category", "E2E")]
  [InlineData("json")]
  [InlineData("messagepack")]
  public async Task LongPollingCoreScenarios(string protocol)
  {
    await environment.EnsureStartedAsync(requireBloodServer: false);
    await BloodInteropRunner.RunAsync(environment, environment.DotnetServerUrl, "longpolling", protocol, "core");
  }

  [Fact]
  [Trait("Category", "E2E")]
  public async Task StatefulReconnectScenario()
  {
    await environment.EnsureStartedAsync(requireBloodServer: false);
    await BloodInteropRunner.RunAsync(environment, environment.DotnetServerUrl, "websockets", "json", "stateful");
  }

  [Fact]
  [Trait("Category", "E2E")]
  public async Task AuthBearerAndBasicScenario()
  {
    await environment.EnsureStartedAsync(requireBloodServer: false);
    await BloodInteropRunner.RunAsync(environment, environment.DotnetServerUrl, "websockets", "json", "auth");
  }

  [Fact]
  [Trait("Category", "E2E")]
  public async Task RedirectNegotiateScenario()
  {
    await environment.EnsureStartedAsync(requireBloodServer: false);
    await BloodInteropRunner.RunAsync(environment, environment.DotnetServerUrl, "websockets", "json", "redirect");
  }
}
