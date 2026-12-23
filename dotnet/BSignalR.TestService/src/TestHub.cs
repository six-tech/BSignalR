using System.Runtime.CompilerServices;
using System.Text.Json.Serialization;
using MessagePack;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;

namespace BSignalR.TestService;

/// <summary>Primary interop hub matching the shared BSignalR test contract.</summary>
public class TestHub(IHubContext<TestHub> hubContext) : Hub
{
  public string Echo(string value) => value;

  public int Add(int left, int right) => left + right;

  public int ThrowHubException(string message) => throw new HubException(message);

  public Task VoidCall()
  {
    TestControls.Record(Context.ConnectionId, "void-call");
    return Task.CompletedTask;
  }

  public void Record(string value) => TestControls.Record(Context.ConnectionId, value);

  public string[] RecordedSends() => TestControls.Recorded(Context.ConnectionId);

  public string ConnectionIdentity() => Context.ConnectionId;

  public string AccessTokenProbe()
  {
    HttpRequest? request = Context.GetHttpContext()?.Request;
    string? header = request?.Headers.Authorization;
    if (header is not null && header.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
    {
      return header["Bearer ".Length..].Trim();
    }

    return request?.Query["access_token"].ToString() ?? string.Empty;
  }

  public string AuthenticatedIdentity()
  {
    if (Context.User?.Identity?.IsAuthenticated != true)
    {
      return string.Empty;
    }

    return $"{Context.User.Identity.AuthenticationType}:{Context.User.Identity.Name}";
  }

  public Task JoinGroup(string group) =>
    Groups.AddToGroupAsync(Context.ConnectionId, group);

  public Task LeaveGroup(string group) =>
    Groups.RemoveFromGroupAsync(Context.ConnectionId, group);

  public Task SendToGroup(string group, string message) =>
    Clients.Group(group).SendAsync("ReceiveGroupMessage", group, message);

  public Task BroadcastAll(string message) =>
    Clients.All.SendAsync("ReceiveBroadcast", message);

  public async IAsyncEnumerable<int> CounterStream(
    int count,
    int delayMs,
    [EnumeratorCancellation] CancellationToken cancellationToken = default)
  {
    for (int value = 1; value <= count; value++)
    {
      if (delayMs > 0)
      {
        await Task.Delay(delayMs, cancellationToken);
      }
      else
      {
        await Task.Yield();
      }

      yield return value;
    }
  }

  public async Task<int> SumStream(IAsyncEnumerable<int> numbers)
  {
    int sum = 0;
    await foreach (int number in numbers)
    {
      sum += number;
    }

    return sum;
  }

  public void RequestClientResult(string callback, int value)
  {
    string connectionId = Context.ConnectionId;
    _ = Task.Run(async () =>
    {
      using CancellationTokenSource timeout = new(TimeSpan.FromSeconds(20));
      try
      {
        int result = await hubContext.Clients.Client(connectionId).InvokeAsync<int>(callback, value, timeout.Token);
        TestControls.RecordClientResult(connectionId, result);
      }
      catch (HubException exception)
      {
        TestControls.RecordClientResultError(connectionId, exception.Message);
      }
    });
  }

  public int? ClientResult() => TestControls.ClientResult(Context.ConnectionId);

  public string? TakeClientResultError() => TestControls.TakeClientResultError(Context.ConnectionId);

  public TestEntity SingleEntity() => new()
  {
    Number = 1,
    Text = "test"
  };

  public ComplexEntity EchoComplex(ComplexEntity entity) => new()
  {
    EntityId = entity.EntityId + 1,
    DisplayName = entity.DisplayName.ToUpperInvariant(),
    Tags = [.. entity.Tags, "server"],
    Nested = entity.Nested is null
      ? null
      : new TestEntity { Text = entity.Nested.Text, Number = entity.Nested.Number * 2 },
    OptionalNote = entity.OptionalNote
  };

  public Task AbortPhysicalTransport()
  {
    string connectionId = Context.ConnectionId;
    TransportFaults.Sever(Context);
    TestControls.Record(connectionId, "transport-aborted");
    return Task.CompletedTask;
  }
}

/// <summary>Authenticated hub mapped at <c>/test-auth</c>.</summary>
[Authorize]
public sealed class AuthHub(IHubContext<TestHub> hubContext) : TestHub(hubContext)
{
}

/// <summary>Simple wire DTO matching JSON and MessagePack string-key contracts.</summary>
[MessagePackObject]
public sealed class TestEntity
{
  [Key("number")]
  [JsonPropertyName("number")]
  public int Number { get; set; }

  [Key("text")]
  [JsonPropertyName("text")]
  public string Text { get; set; } = string.Empty;
}

/// <summary>Complex wire DTO with snake_case field names across JSON and MessagePack.</summary>
[MessagePackObject]
public sealed class ComplexEntity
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
  public TestEntity? Nested { get; set; }

  [Key("optional_note")]
  [JsonPropertyName("optional_note")]
  public string? OptionalNote { get; set; }
}
