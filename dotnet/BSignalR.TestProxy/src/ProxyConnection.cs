using System.Buffers;
using System.Collections.Concurrent;
using System.Globalization;
using System.IO.Pipelines;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Connections;

namespace BSignalR.TestProxy;

/// <summary>Tracks an active relayed tunnel so fault endpoints can sever it immediately.</summary>
public sealed class ActiveTunnel(TcpClient upstream, CancellationTokenSource cancellation)
{
  public void Abort()
  {
    try
    {
      cancellation.Cancel();
    }
    catch (ObjectDisposedException)
    {
    }

    upstream.Close();
  }
}

/// <summary>Configuration, active tunnels, and counters for the fault-injecting test proxy.</summary>
public sealed class ProxyState(
  string user,
  string password,
  IReadOnlySet<string> denied,
  IReadOnlyDictionary<int, int> portRoutes) : IDisposable
{
  readonly ConcurrentDictionary<long, ActiveTunnel> _activeTunnels = new();
  readonly ConcurrentQueue<int> _tunnelPorts = new();
  long _nextTunnelId;
  int _tunnels;
  int _refused;
  int _aborted;

  public static ProxyState From(IConfiguration configuration)
  {
    string password = configuration["TestProxy:Password"] is { Length: > 0 } configured
      ? configured
      : throw new InvalidOperationException("TestProxy:Password is required.");
    HashSet<string> denied = (configuration["TestProxy:Deny"] ?? string.Empty)
      .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
      .ToHashSet(StringComparer.OrdinalIgnoreCase);
    Dictionary<int, int> routes = [];
    foreach (IConfigurationSection child in configuration.GetSection("TestProxy:Routes").GetChildren())
    {
      if (int.TryParse(child.Key, NumberStyles.None, CultureInfo.InvariantCulture, out int fromPort)
          && int.TryParse(child.Value, NumberStyles.None, CultureInfo.InvariantCulture, out int toPort))
      {
        routes[fromPort] = toPort;
      }
    }

    return new ProxyState(configuration["TestProxy:User"] ?? "bsignalr", password, denied, routes);
  }

  public bool Authorized(string? authorization)
  {
    string expected = "Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes($"{user}:{password}"));
    return string.Equals(authorization, expected, StringComparison.Ordinal);
  }

  public bool Denied(string target) => denied.Contains(target);

  public int RoutePort(int port) => portRoutes.TryGetValue(port, out int target) ? target : port;

  public long RegisterTunnel(int localPort, ActiveTunnel tunnel)
  {
    long id = Interlocked.Increment(ref _nextTunnelId);
    _activeTunnels[id] = tunnel;
    _tunnelPorts.Enqueue(localPort);
    Interlocked.Increment(ref _tunnels);
    return id;
  }

  public void UnregisterTunnel(long id) => _activeTunnels.TryRemove(id, out _);

  public int AbortAll()
  {
    int count = 0;
    foreach (KeyValuePair<long, ActiveTunnel> entry in _activeTunnels)
    {
      if (_activeTunnels.TryRemove(entry.Key, out ActiveTunnel? tunnel))
      {
        tunnel.Abort();
        count++;
        Interlocked.Increment(ref _aborted);
      }
    }

    return count;
  }

  public void Refused() => Interlocked.Increment(ref _refused);

  public void Reset()
  {
    AbortAll();
    while (_tunnelPorts.TryDequeue(out _))
    {
    }

    Interlocked.Exchange(ref _tunnels, 0);
    Interlocked.Exchange(ref _refused, 0);
    Interlocked.Exchange(ref _aborted, 0);
  }

  public string Stats() => JsonSerializer.Serialize(new
  {
    tunnels = Volatile.Read(ref _tunnels),
    activeTunnels = _activeTunnels.Count,
    refused = Volatile.Read(ref _refused),
    aborted = Volatile.Read(ref _aborted),
    ports = _tunnelPorts.ToArray()
  });

  public void Dispose() => AbortAll();
}

/// <summary>Handles HTTP control requests and CONNECT tunnels over raw Kestrel connections.</summary>
public static class ProxyConnection
{
  const int HeadLimit = 16 * 1024;

  public static Task HandleAsync(ConnectionContext connection, ProxyState state) =>
    HandleAsync(connection.Transport.Input, connection.Transport.Output, state, connection.ConnectionClosed);

  public static async Task HandleAsync(PipeReader input, PipeWriter output, ProxyState state, CancellationToken closed)
  {
    string? head = await ReadHeadAsync(input, closed);
    if (head is null)
    {
      return;
    }

    string[] lines = head.Split("\r\n");
    string[] request = lines[0].Split(' ');
    if (request.Length < 2)
    {
      await RespondAsync(output, 400, "Bad Request");
      return;
    }

    string method = request[0];
    string target = request[1];
    if (string.Equals(method, "CONNECT", StringComparison.Ordinal))
    {
      string? authorization = lines
        .Skip(1)
        .Select(line => line.Split(':', 2))
        .Where(parts => parts.Length == 2
                        && parts[0].Trim().Equals("Proxy-Authorization", StringComparison.OrdinalIgnoreCase))
        .Select(parts => parts[1].Trim())
        .FirstOrDefault();
      await TunnelAsync(target, authorization, input, output, state, closed);
      return;
    }

    switch ((method, target))
    {
      case ("GET", "/health"):
        await RespondAsync(output, 200, "OK", "{\"status\":\"ready\"}", "application/json");
        break;
      case ("GET", "/stats"):
        await RespondAsync(output, 200, "OK", state.Stats(), "application/json");
        break;
      case ("POST", "/disconnect"):
      case ("POST", "/faults/disconnect"):
        int disconnected = state.AbortAll();
        await RespondAsync(output, 200, "OK", JsonSerializer.Serialize(new { disconnected }), "application/json");
        break;
      case ("POST", "/reset"):
      case ("POST", "/faults/reset"):
        state.Reset();
        await RespondAsync(output, 200, "OK", "{\"status\":\"reset\"}", "application/json");
        break;
      default:
        await RespondAsync(output, 404, "Not Found");
        break;
    }
  }

  static async Task TunnelAsync(
    string target,
    string? authorization,
    PipeReader input,
    PipeWriter output,
    ProxyState state,
    CancellationToken closed)
  {
    if (!state.Authorized(authorization))
    {
      state.Refused();
      await WriteAsync(output, "HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm=\"bsignalr\"\r\nContent-Length: 0\r\n\r\n");
      return;
    }

    if (state.Denied(target))
    {
      state.Refused();
      await RespondAsync(output, 403, "Forbidden");
      return;
    }

    int separator = target.LastIndexOf(':');
    if (separator <= 0 || !int.TryParse(target[(separator + 1)..], NumberStyles.None, CultureInfo.InvariantCulture, out int port))
    {
      await RespondAsync(output, 400, "Bad Request");
      return;
    }

    string host = target[..separator].Trim('[', ']');
    if (host is "localhost" or "127.0.0.1" or "::1")
    {
      host = IPAddress.Loopback.ToString();
      port = state.RoutePort(port);
    }

    using TcpClient upstream = new();
    try
    {
      await upstream.ConnectAsync(host, port, closed);
    }
    catch (SocketException)
    {
      await RespondAsync(output, 502, "Bad Gateway");
      return;
    }

    await WriteAsync(output, "HTTP/1.1 200 Connection established\r\n\r\n");
    await RelayAsync(upstream, input, output, state, closed);
  }

  static async Task RelayAsync(TcpClient upstream, PipeReader input, PipeWriter output, ProxyState state, CancellationToken closed)
  {
    NetworkStream stream = upstream.GetStream();
    using CancellationTokenSource tunnelCts = CancellationTokenSource.CreateLinkedTokenSource(closed);
    int localPort = upstream.Client.LocalEndPoint is IPEndPoint endpoint ? endpoint.Port : 0;
    long id = state.RegisterTunnel(localPort, new ActiveTunnel(upstream, tunnelCts));
    try
    {
      Task toUpstream = input.CopyToAsync(stream, tunnelCts.Token);
      Task toClient = stream.CopyToAsync(output, tunnelCts.Token);
      await Task.WhenAny(toUpstream, toClient);
      await tunnelCts.CancelAsync();
      upstream.Close();
      try
      {
        await Task.WhenAll(toUpstream, toClient);
      }
      catch (Exception exception) when (exception is OperationCanceledException or IOException or ObjectDisposedException or SocketException)
      {
      }
    }
    finally
    {
      state.UnregisterTunnel(id);
      await output.CompleteAsync();
      await input.CompleteAsync();
    }
  }

  static async Task<string?> ReadHeadAsync(PipeReader input, CancellationToken closed)
  {
    while (true)
    {
      ReadResult result;
      try
      {
        result = await input.ReadAsync(closed);
      }
      catch (OperationCanceledException)
      {
        return null;
      }

      ReadOnlySequence<byte> buffer = result.Buffer;
      byte[] bytes = buffer.ToArray();
      int end = IndexOfHeadEnd(bytes);
      if (end >= 0)
      {
        input.AdvanceTo(buffer.GetPosition(end + 4));
        return Encoding.ASCII.GetString(bytes, 0, end);
      }

      if (result.IsCompleted || bytes.Length > HeadLimit)
      {
        return null;
      }

      input.AdvanceTo(buffer.Start, buffer.End);
    }
  }

  static int IndexOfHeadEnd(byte[] bytes)
  {
    for (int index = 0; index + 3 < bytes.Length; index++)
    {
      if (bytes[index] == '\r' && bytes[index + 1] == '\n' && bytes[index + 2] == '\r' && bytes[index + 3] == '\n')
      {
        return index;
      }
    }

    return -1;
  }

  static Task RespondAsync(PipeWriter output, int status, string reason, string body = "", string contentType = "text/plain") =>
    WriteAsync(output, $"HTTP/1.1 {status} {reason}\r\nContent-Type: {contentType}\r\nContent-Length: {Encoding.UTF8.GetByteCount(body)}\r\nConnection: close\r\n\r\n{body}");

  static async Task WriteAsync(PipeWriter output, string text)
  {
    await output.WriteAsync(Encoding.UTF8.GetBytes(text));
    await output.FlushAsync();
  }
}
