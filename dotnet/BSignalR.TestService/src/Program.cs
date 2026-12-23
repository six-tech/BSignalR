using System.Security.Cryptography.X509Certificates;
using BSignalR.TestService;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.AspNetCore.SignalR;

WebApplicationBuilder builder = WebApplication.CreateBuilder(args);
builder.Logging.AddFilter("Microsoft.AspNetCore", LogLevel.Warning);

// Default to HTTP/1.1 across all dynamically allocated Aspire loopback endpoints.
// Optional TLS certificate configuration is applied only when both paths are provided.
X509Certificate2? optionalServerCert = null;
if (builder.Configuration["TestTls:CertificatePath"] is { Length: > 0 } certPath
    && builder.Configuration["TestTls:KeyPath"] is { Length: > 0 } keyPath)
{
  using X509Certificate2 pem = X509Certificate2.CreateFromPemFile(certPath, keyPath);
  optionalServerCert = X509CertificateLoader.LoadPkcs12(pem.Export(X509ContentType.Pkcs12), null);
}

builder.WebHost.ConfigureKestrel(kestrel =>
{
  kestrel.ConfigureEndpointDefaults(listen => listen.Protocols = HttpProtocols.Http1);
  if (optionalServerCert is not null)
  {
    kestrel.ConfigureHttpsDefaults(https => https.ServerCertificate = optionalServerCert);
  }
});

builder.Services.AddCors(cors => cors.AddDefaultPolicy(policy =>
  policy.AllowAnyOrigin().AllowAnyHeader().AllowAnyMethod()));
builder.Services
  .AddAuthentication(TestAuthenticationHandler.SchemeName)
  .AddScheme<AuthenticationSchemeOptions, TestAuthenticationHandler>(TestAuthenticationHandler.SchemeName, null);
builder.Services.AddAuthorization();
builder.Services.AddSingleton(typeof(HubLifetimeManager<>), typeof(TrackingHubLifetimeManager<>));
builder.Services
  .AddSignalR(options => options.EnableDetailedErrors = true)
  .AddHubOptions<TestHub>(options => options.MaximumReceiveMessageSize = 4 * 1024 * 1024)
  .AddMessagePackProtocol();

WebApplication app = builder.Build();

app.UseCors();
app.UseWebSockets(new Microsoft.AspNetCore.Builder.WebSocketOptions { KeepAliveInterval = TimeSpan.FromMinutes(2) });
app.UseLongPollingFaults();
app.UseAuthentication();

// Record the authenticated user associated with each /test-auth connectionToken.
app.Use(async (context, next) =>
{
  if (!context.Request.Path.Equals("/test-auth/negotiate", StringComparison.OrdinalIgnoreCase)
      || context.User.Identity?.IsAuthenticated != true)
  {
    await next();
    return;
  }

  Stream original = context.Response.Body;
  using MemoryStream buffer = new();
  context.Response.Body = buffer;
  try
  {
    await next();
  }
  finally
  {
    context.Response.Body = original;
  }

  byte[] body = buffer.ToArray();
  if (TestControls.ConnectionToken(body) is { } token)
  {
    TestControls.RememberToken(
      token,
      context.User.Identity.Name ?? string.Empty,
      context.User.Identity.AuthenticationType ?? string.Empty);
  }

  await original.WriteAsync(body);
});

app.UseAuthorization();

app.MapGet("/", () => "BSignalR TestService");
app.MapGet("/health", () => Results.Ok(new { status = "ready" }));
app.MapPost("/e2e/reset", () =>
{
  TestControls.Reset();
  TransportFaults.Reset();
  return Results.Ok(new { status = "reset" });
});
app.MapPost("/redirect/negotiate", (HttpContext context) => Results.Json(new
{
  url = $"{context.Request.Scheme}://{context.Request.Host}/test",
  accessToken = "redirect-token"
}));
app.MapPost("/test-auth/refresh", (HttpContext context) =>
{
  if (context.User.Identity?.IsAuthenticated != true)
  {
    return Results.Unauthorized();
  }

  string token = context.Request.Headers["X-SignalR-Connection-Token"].ToString();
  if (string.IsNullOrWhiteSpace(token))
  {
    return Results.BadRequest(new { error = "Missing X-SignalR-Connection-Token header." });
  }

  TestControls.RememberToken(
    token,
    context.User.Identity.Name ?? string.Empty,
    context.User.Identity.AuthenticationType ?? string.Empty);
  return Results.Ok(new { status = "refreshed" });
});

app.MapHub<TestHub>("/test");
app.MapHub<TestHub>("/test-direct");
app.MapHub<TestHub>("/test-longpolling", options =>
  options.Transports = HttpTransportType.LongPolling);
app.MapHub<TestHub>("/test-no-websockets", options =>
  options.Transports = HttpTransportType.ServerSentEvents | HttpTransportType.LongPolling);
app.MapHub<TestHub>("/test-stateful", options =>
  options.AllowStatefulReconnects = true);
app.MapHub<AuthHub>("/test-auth");
app.MapHub<PerfHub>("/perf");

app.Run();
