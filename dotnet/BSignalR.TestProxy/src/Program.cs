using BSignalR.TestProxy;

// Raw TCP/HTTP CONNECT fault-injecting proxy for reconnect and transport resilience tests.
WebApplicationBuilder builder = WebApplication.CreateBuilder(args);
using ProxyState state = ProxyState.From(builder.Configuration);
builder.WebHost.ConfigureKestrel(kestrel =>
  kestrel.ConfigureEndpointDefaults(listen =>
    listen.Use(_ => connection => ProxyConnection.HandleAsync(connection, state))));
WebApplication app = builder.Build();
await app.RunAsync();
