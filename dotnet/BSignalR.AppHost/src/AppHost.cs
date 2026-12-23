using Aspire.Hosting.Dotnet;
using BSignalR.AppHost;

// Compose the BSignalR Aspire graph with dynamically allocated loopback endpoints.
IDistributedApplicationBuilder builder = DistributedApplication.CreateBuilder(args);
string repositoryRoot = RepositoryLayout.FindRoot(builder.AppHostDirectory);

IResourceBuilder<DotnetProjectResource> dotnetService = builder
  .AddDotnetProject(
    "signalr-test-service",
    Path.Combine(repositoryRoot, "dotnet", "BSignalR.TestService", "BSignalR.TestService.csproj"),
    options => options.ExcludeLaunchProfile = true)
  .WithHttpEndpoint(name: "http")
  .WithHttpHealthCheck("/health", endpointName: "http");

bool proxyEnabled = ServerSelection.IsEnabled(
  builder.Configuration,
  "Servers:Proxy",
  "BSIGNALR_E2E_PROFILES",
  "proxy",
  defaultValue: false);

if (proxyEnabled)
{
  IResourceBuilder<ParameterResource> proxyPassword = builder.AddParameter("test-proxy-password", secret: true);
  builder
    .AddDotnetProject(
      "test-proxy",
      Path.Combine(repositoryRoot, "dotnet", "BSignalR.TestProxy", "BSignalR.TestProxy.csproj"),
      options => options.ExcludeLaunchProfile = true)
    .WithHttpEndpoint(name: "http")
    .WithEnvironment("TestProxy__User", "bsignalr")
    .WithEnvironment("TestProxy__Password", proxyPassword)
    .WithEnvironment("TestProxy__Deny", "denied.invalid:80")
    .WithHttpHealthCheck("/health", endpointName: "http")
    .WaitFor(dotnetService);
}

bool bloodEnabled = ServerSelection.IsEnabled(
  builder.Configuration,
  "Servers:Blood",
  "BSIGNALR_E2E_SERVERS",
  "blood",
  defaultValue: true);

if (bloodEnabled)
{
  string entryFullPath = Path.Combine(repositoryRoot, BloodBuild.BloodTestServerSourcePath.Replace('/', Path.DirectorySeparatorChar));
  if (!File.Exists(entryFullPath))
  {
    throw new FileNotFoundException(
      $"Blood test server entry not found at '{BloodBuild.BloodTestServerSourcePath}'. Set BSIGNALR_E2E_SERVERS=dotnet or Servers:Blood=false to run without it.",
      entryFullPath);
  }

  string outputPath = BloodBuild.DefaultOutputPath(repositoryRoot, "blood-test-server");
  string? outputDir = Path.GetDirectoryName(outputPath);
  if (!string.IsNullOrEmpty(outputDir))
  {
    Directory.CreateDirectory(outputDir);
  }

  BloodWorkspaceState workspace = BloodBuild.PrepareWorkspace(repositoryRoot);
  BloodBuildPlan plan = BloodBuild.CreatePlan(repositoryRoot, BloodBuild.BloodTestServerEntry, outputPath);

  IResourceBuilder<ExecutableResource>? prepareStep = null;
  if (workspace.NeedsLock)
  {
    prepareStep = builder.AddExecutable("blood-pkg-lock", plan.Executable, workspace.WorkingDirectory, "pkg", "lock");
  }

  if (workspace.NeedsFetch)
  {
    IResourceBuilder<ExecutableResource> fetchStep = builder.AddExecutable(
      "blood-pkg-fetch",
      plan.Executable,
      workspace.WorkingDirectory,
      "pkg",
      "fetch");
    if (prepareStep is not null)
    {
      fetchStep.WaitForCompletion(prepareStep);
    }

    prepareStep = fetchStep;
  }

  IResourceBuilder<ExecutableResource> bloodServerBuild = builder.AddExecutable(
    "blood-test-server-build",
    plan.Executable,
    plan.WorkingDirectory,
    [.. plan.Arguments]);
  if (prepareStep is not null)
  {
    bloodServerBuild.WaitForCompletion(prepareStep);
  }

  builder
    .AddExecutable("blood-test-server", plan.OutputPath, repositoryRoot)
    .WithHttpEndpoint(name: "http", env: "PORT")
    .WithEnvironment("HOST", "127.0.0.1")
    .WithHttpHealthCheck("/health", endpointName: "http")
    .WaitForCompletion(bloodServerBuild);
}

bool cloudflareEnabled = ServerSelection.IsEnabled(
  builder.Configuration,
  "Servers:Cloudflare",
  "BSIGNALR_E2E_SERVERS",
  "cloudflare",
  defaultValue: false);

if (cloudflareEnabled)
{
  string cfBuildScript = Path.Combine("tests", "cloudflare-fixture", "build.mjs");
  IResourceBuilder<ExecutableResource> cfFixtureBuild = builder.AddExecutable(
    "cf-fixture-build",
    "node",
    repositoryRoot,
    cfBuildScript,
    "--skip-if-present");

  string wranglerEntry = Path.Combine("tools-node", "node_modules", "wrangler", "bin", "wrangler.js");
  string wranglerConfig = Path.Combine("tests", "cloudflare-fixture", "wrangler.toml");
  string wranglerPersistDir = Path.Combine("artifacts-temp", "wrangler-state");
  IResourceBuilder<ExecutableResource> cfService = builder
    .AddExecutable("cf-signalr-test-service", "node", repositoryRoot)
    .WithHttpEndpoint(name: "http")
    .WithHttpHealthCheck("/health", endpointName: "http")
    .WaitForCompletion(cfFixtureBuild);

  EndpointReference cfHttpEndpoint = cfService.GetEndpoint("http");
  cfService.WithArgs(context =>
  {
    context.Args.Add(wranglerEntry);
    context.Args.Add("dev");
    context.Args.Add("--config");
    context.Args.Add(wranglerConfig);
    context.Args.Add("--local");
    context.Args.Add("--ip");
    context.Args.Add("127.0.0.1");
    context.Args.Add("--port");
    context.Args.Add(cfHttpEndpoint.Property(EndpointProperty.TargetPort));
    context.Args.Add("--persist-to");
    context.Args.Add(wranglerPersistDir);
  });
}

await builder.Build().RunAsync();
