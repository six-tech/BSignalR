using System.Collections.Concurrent;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.Http.Connections.Features;
using Microsoft.AspNetCore.SignalR;

namespace BSignalR.TestService;

/// <summary>
/// Test-only transport fault helper for severing active physical transports and Long Polling polls.
/// </summary>
public static class TransportFaults
{
  static readonly ConcurrentDictionary<string, HttpContext> _polls = new(StringComparer.Ordinal);
  static readonly ConcurrentDictionary<string, byte> _severedTokens = new(StringComparer.Ordinal);

  public static void Reset()
  {
    _severedTokens.Clear();
    _polls.Clear();
  }

  public static void Sever(HubCallerContext context)
  {
    HttpContext httpContext = context.GetHttpContext()
      ?? throw new InvalidOperationException("SignalR transport has no HTTP context.");
    if (context.Features.Get<IHttpTransportFeature>()?.TransportType != HttpTransportType.LongPolling)
    {
      httpContext.Abort();
      return;
    }

    string token = httpContext.Request.Query["id"].ToString();
    _severedTokens[token] = 0;
    if (_polls.TryRemove(token, out HttpContext? poll))
    {
      poll.Abort();
    }
  }

  public static void UseLongPollingFaults(this IApplicationBuilder app) =>
    app.Use(async (context, next) =>
    {
      if (!HttpMethods.IsGet(context.Request.Method)
          || context.WebSockets.IsWebSocketRequest
          || context.Request.Headers.Accept.ToString().Contains("text/event-stream", StringComparison.Ordinal)
          || context.Request.Query["id"].ToString() is not { Length: > 0 } token)
      {
        await next();
        return;
      }

      if (_severedTokens.ContainsKey(token))
      {
        context.Response.StatusCode = StatusCodes.Status404NotFound;
        return;
      }

      _polls[token] = context;
      try
      {
        await next();
      }
      finally
      {
        _polls.TryRemove(new KeyValuePair<string, HttpContext>(token, context));
      }
    });
}
