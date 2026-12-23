using System.Collections.Concurrent;
using System.Text.Json;
using Microsoft.AspNetCore.SignalR;

namespace BSignalR.TestService;

/// <summary>
/// Test-only service state shared by hubs and middleware: recorded sends, client results,
/// and authenticated connection-token bindings.
/// </summary>
public static class TestControls
{
  static readonly ConcurrentDictionary<string, ConcurrentQueue<string>> _recordedSends = new(StringComparer.Ordinal);
  static readonly ConcurrentDictionary<string, int> _clientResults = new(StringComparer.Ordinal);
  static readonly ConcurrentDictionary<string, string> _clientResultErrors = new(StringComparer.Ordinal);
  static readonly ConcurrentDictionary<string, (string Name, string Scheme)> _authenticatedTokens = new(StringComparer.Ordinal);
  static readonly ConcurrentDictionary<string, HubConnectionContext> _connections = new(StringComparer.Ordinal);

  /// <summary>Clears every probe and state map between end-to-end tests.</summary>
  public static void Reset()
  {
    _recordedSends.Clear();
    _clientResults.Clear();
    _clientResultErrors.Clear();
    _authenticatedTokens.Clear();
  }

  public static void Record(string connectionId, string value) =>
    _recordedSends.GetOrAdd(connectionId, static _ => new ConcurrentQueue<string>()).Enqueue(value);

  public static string[] Recorded(string connectionId) =>
    _recordedSends.TryGetValue(connectionId, out ConcurrentQueue<string>? values) ? [.. values] : [];

  public static void RecordClientResult(string connectionId, int value) =>
    _clientResults[connectionId] = value;

  public static int? ClientResult(string connectionId) =>
    _clientResults.TryGetValue(connectionId, out int value) ? value : null;

  public static void RecordClientResultError(string connectionId, string message) =>
    _clientResultErrors[connectionId] = message;

  public static string? TakeClientResultError(string connectionId) =>
    _clientResultErrors.TryRemove(connectionId, out string? message) ? message : null;

  public static void RememberToken(string connectionToken, string name, string scheme) =>
    _authenticatedTokens[connectionToken] = (name, scheme);

  public static bool TryGetTokenUser(string connectionToken, out (string Name, string Scheme) user) =>
    _authenticatedTokens.TryGetValue(connectionToken, out user);

  public static void Connected(HubConnectionContext connection) =>
    _connections[connection.ConnectionId] = connection;

  public static void Disconnected(string connectionId) =>
    _connections.TryRemove(connectionId, out _);

  public static string? ConnectionToken(byte[] negotiateBody)
  {
    try
    {
      using JsonDocument document = JsonDocument.Parse(negotiateBody);
      return document.RootElement.TryGetProperty("connectionToken", out JsonElement token)
        ? token.GetString()
        : null;
    }
    catch (JsonException)
    {
      return null;
    }
  }
}

/// <summary>Tracks hub connections for test inspection.</summary>
public sealed class TrackingHubLifetimeManager<THub>(ILogger<DefaultHubLifetimeManager<THub>> logger)
  : DefaultHubLifetimeManager<THub>(logger) where THub : Hub
{
  public override Task OnConnectedAsync(HubConnectionContext connection)
  {
    TestControls.Connected(connection);
    return base.OnConnectedAsync(connection);
  }

  public override Task OnDisconnectedAsync(HubConnectionContext connection)
  {
    TestControls.Disconnected(connection.ConnectionId);
    return base.OnDisconnectedAsync(connection);
  }
}
