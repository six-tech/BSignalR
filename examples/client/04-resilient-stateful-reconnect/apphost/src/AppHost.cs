using BSignalR.AppHost;

IDistributedApplicationBuilder builder = DistributedApplication.CreateBuilder(args);
string repositoryRoot = RepositoryLayout.FindRoot(builder.AppHostDirectory);

const string exampleDir = "04-resilient-stateful-reconnect";
string serverEntry = "ex_client_04_server.main";
string clientEntry = "ex_client_04_client.main";
string serverOut = BloodBuild.DefaultOutputPath(repositoryRoot, "ex-client-04-server");
string clientOut = BloodBuild.DefaultOutputPath(repositoryRoot, "ex-client-04-client");

string? binDir = Path.GetDirectoryName(serverOut);
if (!string.IsNullOrEmpty(binDir))
{
  Directory.CreateDirectory(binDir);
}

BloodWorkspaceState workspace = BloodBuild.PrepareWorkspace(repositoryRoot);
BloodBuildPlan serverPlan = BloodBuild.CreatePlan(repositoryRoot, serverEntry, serverOut);
BloodBuildPlan clientPlan = BloodBuild.CreatePlan(repositoryRoot, clientEntry, clientOut);

IResourceBuilder<ExecutableResource>? prepareStep = null;
if (workspace.NeedsLock)
{
  prepareStep = builder.AddExecutable("blood-pkg-lock", serverPlan.Executable, workspace.WorkingDirectory, "pkg", "lock");
}

if (workspace.NeedsFetch)
{
  IResourceBuilder<ExecutableResource> fetchStep = builder.AddExecutable(
    "blood-pkg-fetch",
    serverPlan.Executable,
    workspace.WorkingDirectory,
    "pkg",
    "fetch");
  if (prepareStep is not null)
  {
    fetchStep.WaitForCompletion(prepareStep);
  }

  prepareStep = fetchStep;
}

IResourceBuilder<ExecutableResource> serverBuild = builder.AddExecutable(
  "resilient-server-build",
  serverPlan.Executable,
  serverPlan.WorkingDirectory,
  [.. serverPlan.Arguments]);
if (prepareStep is not null)
{
  serverBuild.WaitForCompletion(prepareStep);
}

IResourceBuilder<ExecutableResource> clientBuild = builder
  .AddExecutable(
    "resilient-client-build",
    clientPlan.Executable,
    clientPlan.WorkingDirectory,
    [.. clientPlan.Arguments])
  .WaitForCompletion(serverBuild);

IResourceBuilder<ExecutableResource> server = builder
  .AddExecutable("resilient-server", serverPlan.OutputPath, repositoryRoot)
  .WithHttpEndpoint(name: "http", env: "PORT")
  .WithEnvironment("HOST", "127.0.0.1")
  .WithHttpHealthCheck("/health", endpointName: "http")
  .WaitForCompletion(serverBuild);

builder
  .AddExecutable("resilient-client", clientPlan.OutputPath, repositoryRoot)
  .WithHttpEndpoint(name: "http", env: "CLIENT_PORT")
  .WithEnvironment("SIGNALR_URL", server.GetEndpoint("http"))
  .WithEnvironment("WEB_ROOT", Path.Combine(repositoryRoot, "examples", "client", exampleDir, "web"))
  .WithHttpHealthCheck("/health", endpointName: "http")
  .WaitForCompletion(clientBuild)
  .WaitFor(server);

await builder.Build().RunAsync();
