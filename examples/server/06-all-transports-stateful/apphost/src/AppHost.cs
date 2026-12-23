using BSignalR.AppHost;

IDistributedApplicationBuilder builder = DistributedApplication.CreateBuilder(args);
string repositoryRoot = RepositoryLayout.FindRoot(builder.AppHostDirectory);
string exampleRoot = Path.Combine(repositoryRoot, "examples", "server", "06-all-transports-stateful");

const string serverEntry = "ex_server_06_server.main";
const string clientEntry = "ex_server_06_client.main";

string serverOutput = BloodBuild.DefaultOutputPath(repositoryRoot, "ex-server-06-server");
string clientOutput = BloodBuild.DefaultOutputPath(repositoryRoot, "ex-server-06-client");
string? outputDir = Path.GetDirectoryName(serverOutput);
if (!string.IsNullOrEmpty(outputDir))
{
  Directory.CreateDirectory(outputDir);
}

BloodWorkspaceState workspace = BloodBuild.PrepareWorkspace(repositoryRoot);
BloodBuildPlan serverPlan = BloodBuild.CreatePlan(repositoryRoot, serverEntry, serverOutput);
BloodBuildPlan clientPlan = BloodBuild.CreatePlan(repositoryRoot, clientEntry, clientOutput);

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
  "all-transports-stateful-server-build",
  serverPlan.Executable,
  serverPlan.WorkingDirectory,
  [.. serverPlan.Arguments]);
if (prepareStep is not null)
{
  serverBuild.WaitForCompletion(prepareStep);
}

IResourceBuilder<ExecutableResource> clientBuild = builder
  .AddExecutable(
    "all-transports-stateful-client-build",
    clientPlan.Executable,
    clientPlan.WorkingDirectory,
    [.. clientPlan.Arguments])
  .WaitForCompletion(serverBuild);

IResourceBuilder<ExecutableResource> server = builder
  .AddExecutable("all-transports-stateful-server", serverPlan.OutputPath, repositoryRoot)
  .WithHttpEndpoint(name: "http", env: "PORT")
  .WithEnvironment("HOST", "127.0.0.1")
  .WithHttpHealthCheck("/health", endpointName: "http")
  .WaitForCompletion(serverBuild);

builder
  .AddExecutable("all-transports-stateful-client", clientPlan.OutputPath, repositoryRoot)
  .WithHttpEndpoint(name: "http", env: "CLIENT_PORT")
  .WithEnvironment("HOST", "127.0.0.1")
  .WithEnvironment("SIGNALR_URL", server.GetEndpoint("http"))
  .WithEnvironment("WEB_ROOT", Path.Combine(exampleRoot, "web"))
  .WithHttpHealthCheck("/health", endpointName: "http")
  .WaitForCompletion(clientBuild)
  .WaitFor(server);

await builder.Build().RunAsync();
