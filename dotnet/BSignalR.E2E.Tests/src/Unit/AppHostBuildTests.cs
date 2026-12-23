using BSignalR.AppHost;

namespace BSignalR.E2E.Tests.Unit;

/// <summary>Unit tests for <see cref="RepositoryLayout"/>, <see cref="ServerSelection"/>, and <see cref="BloodBuild"/>.</summary>
public sealed class AppHostBuildTests
{
  [Fact]
  [Trait("Category", "Unit")]
  public void RepositoryLayoutFindsSolutionRoot()
  {
    string root = RepositoryLayout.FindRoot(AppContext.BaseDirectory);
    Assert.True(File.Exists(Path.Combine(root, RepositoryLayout.SolutionFile)));
  }

  [Fact]
  [Trait("Category", "Unit")]
  public void ResolveProfileSupportsReleaseDevAndRejectsInvalid()
  {
    Assert.Equal("release", BloodBuild.ResolveProfile(string.Empty));
    Assert.Equal("release", BloodBuild.ResolveProfile("release"));
    Assert.Equal("dev", BloodBuild.ResolveProfile("DEV"));
    Assert.Throws<ArgumentException>(() => BloodBuild.ResolveProfile("profile-invalid"));
  }

  [Fact]
  [Trait("Category", "Unit")]
  public void ResolveExecutableNameAppliesExeSuffixOnWindowsOnly()
  {
    Assert.Equal("blood-test-server.exe", BloodBuild.ResolveExecutableName("blood-test-server", isWindows: true));
    Assert.Equal("blood-test-server.exe", BloodBuild.ResolveExecutableName("blood-test-server.exe", isWindows: true));
    Assert.Equal("blood-test-server", BloodBuild.ResolveExecutableName("blood-test-server", isWindows: false));
  }

  [Fact]
  [Trait("Category", "Unit")]
  public void CreatePlanUsesDirectRepoOnPosixAndStagingOnWindows()
  {
    string root = Path.Combine(Path.GetTempPath(), "bsignalr-plan-test");
    string output = Path.Combine(root, "artifacts-temp", "bin", "blood-test-server");

    Assert.Equal("blood_test_server.main", BloodBuild.BloodTestServerEntry);
    Assert.Equal("blood_interop_client.main", BloodBuild.BloodInteropClientEntry);

    BloodBuildPlan posixPlan = BloodBuild.CreatePlan(
      root,
      BloodBuild.BloodTestServerEntry,
      output,
      profile: "release",
      isWindows: false);

    Assert.False(posixPlan.UsesWindowsStaging);
    Assert.Null(posixPlan.StagingRoot);
    Assert.Equal(root, posixPlan.WorkingDirectory);
    Assert.Equal(["build", "blood_test_server.main", "-o", output, "--release"], posixPlan.Arguments);

    BloodBuildPlan winPlan = BloodBuild.CreatePlan(
      root,
      BloodBuild.BloodInteropClientEntry,
      output + ".exe",
      profile: "dev",
      isWindows: true);

    Assert.True(winPlan.UsesWindowsStaging);
    Assert.Equal(Path.Combine(root, "artifacts-temp", "win-ws"), winPlan.StagingRoot);
    Assert.Equal(winPlan.StagingRoot, winPlan.WorkingDirectory);
    Assert.Equal(["build", "blood_interop_client.main", "-o", output + ".exe", "--dev"], winPlan.Arguments);
  }

  [Fact]
  [Trait("Category", "Unit")]
  public void StageWindowsWorkspaceCopiesIncrementallySkipsArtifactsAndProtectsLockfile()
  {
    string tempRoot = Path.Combine(Path.GetTempPath(), $"bsignalr-stage-{Guid.NewGuid():N}");
    string repoRoot = Path.Combine(tempRoot, "repo");
    string stagingRoot = Path.Combine(repoRoot, "artifacts-temp", "win-ws");

    try
    {
      Directory.CreateDirectory(Path.Combine(repoRoot, "pkg", "sample", "src"));
      Directory.CreateDirectory(Path.Combine(repoRoot, "pkg", "sample", "bin"));
      Directory.CreateDirectory(Path.Combine(repoRoot, "pkg", "sample", "obj"));
      Directory.CreateDirectory(Path.Combine(repoRoot, "tests", "blood-test-server", "src"));
      Directory.CreateDirectory(Path.Combine(repoRoot, "tests", "node_modules", "ignored"));
      Directory.CreateDirectory(Path.Combine(repoRoot, "examples", "01-chat"));
      Directory.CreateDirectory(Path.Combine(repoRoot, "examples", "dist"));
      Directory.CreateDirectory(Path.Combine(repoRoot, ".blood", "store"));

      File.WriteAllText(Path.Combine(repoRoot, "workspace.blood"), "Workspace {}");
      File.WriteAllText(Path.Combine(repoRoot, "package.lock"), "linux-lock-original");
      File.WriteAllText(Path.Combine(repoRoot, "pkg", "sample", "package.blood"), "Package {}");
      File.WriteAllText(Path.Combine(repoRoot, "pkg", "sample", "src", "lib.blood"), "pub fn ok() {}");
      File.WriteAllText(Path.Combine(repoRoot, "pkg", "sample", "bin", "ignored.txt"), "skip");
      File.WriteAllText(Path.Combine(repoRoot, "pkg", "sample", "obj", "ignored.txt"), "skip");
      File.WriteAllText(Path.Combine(repoRoot, "tests", "blood-test-server", "src", "main.blood"), "pub fn main() {}");
      File.WriteAllText(Path.Combine(repoRoot, "tests", "node_modules", "ignored", "x.js"), "skip");
      File.WriteAllText(Path.Combine(repoRoot, "examples", "01-chat", "main.blood"), "pub fn main() {}");
      File.WriteAllText(Path.Combine(repoRoot, "examples", "dist", "bundle.js"), "skip");

      BloodBuild.StageWindowsWorkspace(repoRoot, stagingRoot);

      Assert.True(File.Exists(Path.Combine(stagingRoot, "workspace.blood")));
      Assert.True(File.Exists(Path.Combine(stagingRoot, "pkg", "sample", "src", "lib.blood")));
      Assert.True(File.Exists(Path.Combine(stagingRoot, "tests", "blood-test-server", "src", "main.blood")));
      Assert.True(File.Exists(Path.Combine(stagingRoot, "examples", "01-chat", "main.blood")));
      Assert.False(File.Exists(Path.Combine(stagingRoot, "package.lock")));
      Assert.False(File.Exists(Path.Combine(stagingRoot, "pkg", "sample", "bin", "ignored.txt")));
      Assert.False(File.Exists(Path.Combine(stagingRoot, "pkg", "sample", "obj", "ignored.txt")));
      Assert.False(File.Exists(Path.Combine(stagingRoot, "tests", "node_modules", "ignored", "x.js")));
      Assert.False(File.Exists(Path.Combine(stagingRoot, "examples", "dist", "bundle.js")));
      Assert.Equal("linux-lock-original", File.ReadAllText(Path.Combine(repoRoot, "package.lock")));
      Assert.True(BloodBuild.IsStagingLockStale(stagingRoot));

      // Writing a newer lock inside staging makes it fresh; touching package.blood makes it stale again.
      string stagedLock = Path.Combine(stagingRoot, "package.lock");
      DateTime baseTime = DateTime.UtcNow.AddMinutes(-5);
      File.SetLastWriteTimeUtc(Path.Combine(stagingRoot, "workspace.blood"), baseTime);
      File.SetLastWriteTimeUtc(Path.Combine(stagingRoot, "pkg", "sample", "package.blood"), baseTime);
      File.WriteAllText(stagedLock, "win-lock");
      File.SetLastWriteTimeUtc(stagedLock, baseTime.AddMinutes(1));
      Assert.False(BloodBuild.IsStagingLockStale(stagingRoot));

      File.SetLastWriteTimeUtc(Path.Combine(stagingRoot, "pkg", "sample", "package.blood"), baseTime.AddMinutes(2));
      Assert.True(BloodBuild.IsStagingLockStale(stagingRoot));
    }
    finally
    {
      if (Directory.Exists(tempRoot))
      {
        Directory.Delete(tempRoot, recursive: true);
      }
    }
  }

  [Fact]
  [Trait("Category", "Unit")]
  public void ServerSelectionRespectsExplicitConfigEnvTokensAndDefault()
  {
    Assert.True(ServerSelection.Evaluate("true", "dotnet", "blood", defaultValue: false));
    Assert.False(ServerSelection.Evaluate("false", "all", "blood", defaultValue: true));
    Assert.False(ServerSelection.Evaluate(null, "dotnet", "blood", defaultValue: true));
    Assert.True(ServerSelection.Evaluate(null, "dotnet, blood", "blood", defaultValue: false));
    Assert.True(ServerSelection.Evaluate(null, "all", "proxy", defaultValue: false));
    Assert.True(ServerSelection.Evaluate(null, null, "blood", defaultValue: true));
    Assert.False(ServerSelection.Evaluate(null, null, "proxy", defaultValue: false));
  }
}
