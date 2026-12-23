using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading.Channels;
using BSignalR.E2E.Tests.Infrastructure;
using MessagePack;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.Http.Connections.Client;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.DependencyInjection;

namespace BSignalR.E2E.Tests.Scenarios;

/// <summary>
/// Exercises the official <c>Microsoft.AspNetCore.SignalR.Client</c> (+ MessagePack) against
/// <c>blood-test-server</c> orchestrated by Aspire.
/// </summary>
[Collection(AspireTestGroup.Name)]
public sealed class DotNetClientToBloodServerTests(AspireEnvironment environment)
{
  static HubConnection BuildClient(
    Uri baseUrl,
    string hubPath,
    string protocol,
    HttpTransportType transports = HttpTransportType.WebSockets,
    bool skipNegotiation = false,
    bool statefulReconnect = false,
    Action<HttpConnectionOptions>? configureHttp = null)
  {
    IHubConnectionBuilder builder = new HubConnectionBuilder()
      .WithUrl(new Uri(baseUrl, hubPath), options =>
      {
        options.Transports = transports;
        options.SkipNegotiation = skipNegotiation;
        configureHttp?.Invoke(options);
      });

    if (string.Equals(protocol, "messagepack", StringComparison.Ordinal))
    {
      builder.AddMessagePackProtocol();
    }

    if (statefulReconnect)
    {
      builder.WithStatefulReconnect();
    }

    return builder.Build();
  }

  [Theory]
  [Trait("Category", "E2E")]
  [InlineData("json")]
  [InlineData("messagepack")]
  public async Task WebSocketsCoreGroupsStreamsClientResultsAndDtos(string protocol)
  {
    await environment.EnsureStartedAsync(requireBloodServer: true);
    Uri baseUrl = environment.BloodServerUrl;
    await AspireEnvironment.ResetAsync(baseUrl);

    await using HubConnection primary = BuildClient(baseUrl, "/test", protocol, HttpTransportType.WebSockets);
    await using HubConnection peer = BuildClient(baseUrl, "/test", protocol, HttpTransportType.WebSockets);

    TaskCompletionSource<string> broadcastReceived = new(TaskCreationOptions.RunContinuationsAsynchronously);
    TaskCompletionSource<(string Group, string Message)> groupReceived = new(TaskCreationOptions.RunContinuationsAsynchronously);
    peer.On<string>("ReceiveBroadcast", message => broadcastReceived.TrySetResult(message));
    peer.On<string, string>("ReceiveGroupMessage", (group, message) => groupReceived.TrySetResult((group, message)));
    primary.On<int, int>("DoubleClientResult", value => value * 2);

    await primary.StartAsync();
    await peer.StartAsync();

    // Echo, Add, and HubException error propagation.
    Assert.Equal("hello-blood", await primary.InvokeAsync<string>("Echo", "hello-blood"));
    Assert.Equal(42, await primary.InvokeAsync<int>("Add", 19, 23));

    HubException hubException = await Assert.ThrowsAsync<HubException>(() =>
      primary.InvokeAsync<int>("ThrowHubException", "custom-hub-error"));
    Assert.Contains("custom-hub-error", hubException.Message, StringComparison.Ordinal);

    // Groups and BroadcastAll.
    await peer.InvokeAsync("JoinGroup", "room-alpha");
    await primary.InvokeAsync("SendToGroup", "room-alpha", "hi-group");
    (string group, string message) = await groupReceived.Task.WaitAsync(TimeSpan.FromSeconds(10));
    Assert.Equal(("room-alpha", "hi-group"), (group, message));

    await primary.InvokeAsync("BroadcastAll", "hi-everyone");
    Assert.Equal("hi-everyone", await broadcastReceived.Task.WaitAsync(TimeSpan.FromSeconds(10)));

    // Server-to-client streaming.
    List<int> streamed = [];
    await foreach (int item in primary.StreamAsync<int>("CounterStream", 5, 1))
    {
      streamed.Add(item);
    }

    Assert.Equal([1, 2, 3, 4, 5], streamed);

    // Client-to-server upload streaming.
    Channel<int> upload = Channel.CreateUnbounded<int>();
    Task<int> sumTask = primary.InvokeAsync<int>("SumStream", upload.Reader);
    await upload.Writer.WriteAsync(10);
    await upload.Writer.WriteAsync(20);
    await upload.Writer.WriteAsync(12);
    upload.Writer.Complete();
    Assert.Equal(42, await sumTask.WaitAsync(TimeSpan.FromSeconds(10)));

    // Server-to-client invocation (client result).
    await primary.SendAsync("RequestClientResult", "DoubleClientResult", 21);
    int? clientResult = null;
    DateTime deadline = DateTime.UtcNow.AddSeconds(10);
    while (DateTime.UtcNow < deadline && clientResult is null)
    {
      clientResult = await primary.InvokeAsync<int?>("ClientResult");
      if (clientResult is null)
      {
        await Task.Delay(50);
      }
    }

    Assert.Equal(42, clientResult);

    // Typed DTOs (SingleEntity and EchoComplex).
    TestEntityDto single = await primary.InvokeAsync<TestEntityDto>("SingleEntity");
    Assert.Equal(1, single.Number);
    Assert.Equal("test", single.Text);

    ComplexEntityDto complexInput = new()
    {
      EntityId = 7,
      DisplayName = "blood",
      Tags = ["interop"],
      Nested = new TestEntityDto { Number = 5, Text = "inner" },
      OptionalNote = "kept"
    };
    ComplexEntityDto complexOutput = await primary.InvokeAsync<ComplexEntityDto>("EchoComplex", complexInput);
    Assert.Equal(8, complexOutput.EntityId);
    Assert.Equal("BLOOD", complexOutput.DisplayName);
    Assert.Equal(["interop", "server"], complexOutput.Tags);
    Assert.NotNull(complexOutput.Nested);
    Assert.Equal(10, complexOutput.Nested.Number);
    Assert.Equal("inner", complexOutput.Nested.Text);
    Assert.Equal("kept", complexOutput.OptionalNote);

    // Direct WebSocket with skipNegotiation on /test-direct.
    await using HubConnection direct = BuildClient(
      baseUrl,
      "/test-direct",
      protocol,
      HttpTransportType.WebSockets,
      skipNegotiation: true);
    await direct.StartAsync();
    Assert.Equal(99, await direct.InvokeAsync<int>("Add", 40, 59));
  }

  [Fact]
  [Trait("Category", "E2E")]
  public async Task ServerSentEventsJsonCoreAndStreaming()
  {
    await environment.EnsureStartedAsync(requireBloodServer: true);
    Uri baseUrl = environment.BloodServerUrl;
    await AspireEnvironment.ResetAsync(baseUrl);

    await using HubConnection sse = BuildClient(baseUrl, "/test-no-websockets", "json", HttpTransportType.ServerSentEvents);
    await sse.StartAsync();

    Assert.Equal("sse-ok", await sse.InvokeAsync<string>("Echo", "sse-ok"));
    Assert.Equal(33, await sse.InvokeAsync<int>("Add", 11, 22));

    List<int> streamed = [];
    await foreach (int item in sse.StreamAsync<int>("CounterStream", 4, 1))
    {
      streamed.Add(item);
    }

    Assert.Equal([1, 2, 3, 4], streamed);
  }

  [Theory]
  [Trait("Category", "E2E")]
  [InlineData("json")]
  [InlineData("messagepack")]
  public async Task LongPollingCoreAndVoidCalls(string protocol)
  {
    await environment.EnsureStartedAsync(requireBloodServer: true);
    Uri baseUrl = environment.BloodServerUrl;
    await AspireEnvironment.ResetAsync(baseUrl);

    await using HubConnection lp = BuildClient(baseUrl, "/test-longpolling", protocol, HttpTransportType.LongPolling);
    await lp.StartAsync();

    Assert.Equal("lp-ok", await lp.InvokeAsync<string>("Echo", "lp-ok"));
    Assert.Equal(11, await lp.InvokeAsync<int>("Add", 5, 6));

    await lp.SendAsync("VoidCall");
    string[] recorded = [];
    DateTime deadline = DateTime.UtcNow.AddSeconds(10);
    while (DateTime.UtcNow < deadline && !recorded.Contains("void-call", StringComparer.Ordinal))
    {
      recorded = await lp.InvokeAsync<string[]>("RecordedSends");
      if (!recorded.Contains("void-call", StringComparer.Ordinal))
      {
        await Task.Delay(50);
      }
    }

    Assert.Contains("void-call", recorded);
  }

  [Theory]
  [Trait("Category", "E2E")]
  [InlineData("json")]
  [InlineData("messagepack")]
  public async Task StatefulReconnectHubConnectsAndInvokes(string protocol)
  {
    await environment.EnsureStartedAsync(requireBloodServer: true);
    Uri baseUrl = environment.BloodServerUrl;
    await AspireEnvironment.ResetAsync(baseUrl);

    await using HubConnection stateful = BuildClient(
      baseUrl,
      "/test-stateful",
      protocol,
      HttpTransportType.WebSockets,
      statefulReconnect: true);
    await stateful.StartAsync();

    Assert.False(string.IsNullOrWhiteSpace(stateful.ConnectionId));
    Assert.Equal("stateful-ok", await stateful.InvokeAsync<string>("Echo", "stateful-ok"));
  }

  [Fact]
  [Trait("Category", "E2E")]
  public async Task AuthBearerBasicAndRefreshEndpoint()
  {
    await environment.EnsureStartedAsync(requireBloodServer: true);
    Uri baseUrl = environment.BloodServerUrl;
    await AspireEnvironment.ResetAsync(baseUrl);

    // Bearer token authentication.
    await using HubConnection bearer = BuildClient(
      baseUrl,
      "/test-auth",
      "json",
      HttpTransportType.WebSockets,
      configureHttp: options => options.AccessTokenProvider = () => Task.FromResult<string?>("e2e-token"));
    await bearer.StartAsync();
    Assert.Equal("Bearer:e2e-bearer", await bearer.InvokeAsync<string>("AuthenticatedIdentity"));

    // Basic authentication header.
    string basicValue = Convert.ToBase64String(Encoding.UTF8.GetBytes("e2e-user:e2e-password"));
    await using HubConnection basic = BuildClient(
      baseUrl,
      "/test-auth",
      "json",
      HttpTransportType.WebSockets,
      configureHttp: options => options.Headers["Authorization"] = $"Basic {basicValue}");
    await basic.StartAsync();
    Assert.Equal("Basic:e2e-user", await basic.InvokeAsync<string>("AuthenticatedIdentity"));

    // POST /test-auth/refresh requires X-SignalR-Connection-Token header.
    using HttpClient http = new() { Timeout = TimeSpan.FromSeconds(15) };
    http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", "e2e-token");
    using HttpResponseMessage negotiateResponse = await http.PostAsync(new Uri(baseUrl, "/test-auth/negotiate?negotiateVersion=1"), null);
    negotiateResponse.EnsureSuccessStatusCode();
    using JsonDocument negotiateJson = JsonDocument.Parse(await negotiateResponse.Content.ReadAsStringAsync());
    string connectionToken = negotiateJson.RootElement.GetProperty("connectionToken").GetString()!;

    using HttpRequestMessage refreshRequest = new(HttpMethod.Post, new Uri(baseUrl, "/test-auth/refresh"));
    refreshRequest.Headers.Add("X-SignalR-Connection-Token", connectionToken);
    using HttpResponseMessage refreshResponse = await http.SendAsync(refreshRequest);
    Assert.Equal(HttpStatusCode.OK, refreshResponse.StatusCode);
  }
}

/// <summary>Wire DTO matching JSON and MessagePack string keys for <c>SingleEntity</c>.</summary>
[MessagePackObject]
public sealed class TestEntityDto
{
  [Key("number")]
  [JsonPropertyName("number")]
  public int Number { get; set; }

  [Key("text")]
  [JsonPropertyName("text")]
  public string Text { get; set; } = string.Empty;
}

/// <summary>Wire DTO matching JSON and MessagePack snake_case keys for <c>EchoComplex</c>.</summary>
[MessagePackObject]
public sealed class ComplexEntityDto
{
  [Key("entity_id")]
  [JsonPropertyName("entity_id")]
  public int EntityId { get; set; }

  [Key("display_name")]
  [JsonPropertyName("display_name")]
  public string DisplayName { get; set; } = string.Empty;

  [Key("tags")]
  [JsonPropertyName("tags")]
  public List<string> Tags { get; set; } = [];

  [Key("nested")]
  [JsonPropertyName("nested")]
  public TestEntityDto? Nested { get; set; }

  [Key("optional_note")]
  [JsonPropertyName("optional_note")]
  public string? OptionalNote { get; set; }
}
