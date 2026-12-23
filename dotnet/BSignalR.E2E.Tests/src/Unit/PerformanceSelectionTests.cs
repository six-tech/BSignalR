using BSignalR.AppHost;
using BSignalR.E2E.Tests.Performance;

namespace BSignalR.E2E.Tests.Unit;

/// <summary>Unit tests for <see cref="PerformanceSelection"/>, <see cref="PerformanceRunner"/>, and <see cref="BloodBuild"/> perf constants.</summary>
public sealed class PerformanceSelectionTests
{
  [Fact]
  [Trait("Category", "Unit")]
  public void BloodBuildExposesPerfConstants()
  {
    Assert.Equal("bsignalr_perf.main", BloodBuild.BloodPerfEntry);
    Assert.Equal("tests/perf/src/main.blood", BloodBuild.BloodPerfSourcePath);
  }

  [Fact]
  [Trait("Category", "Unit")]
  public void SelectionParsesAllAndSubsetAndRejectsInvalid()
  {
    PerformanceSelection all = PerformanceSelection.Parse("all", null);
    Assert.Equal("quick", all.Scale);
    Assert.Equal(8, all.Rows().Count);
    Assert.Equal(4, PerformanceSelection.Pairings.Count);

    PerformanceSelection subset = PerformanceSelection.Parse("fan-in, invoke-latency", "FULL");
    Assert.Equal("full", subset.Scale);
    Assert.Equal(
      ["invoke-latency/json", "invoke-latency/messagepack", "fan-in/json", "fan-in/messagepack"],
      subset.Rows().Select(row => row.Id));

    Assert.Throws<ArgumentException>(() => PerformanceSelection.Parse(null, "quick"));
    Assert.Throws<ArgumentException>(() => PerformanceSelection.Parse("", "quick"));
    Assert.Throws<ArgumentException>(() => PerformanceSelection.Parse("bogus", "quick"));
    Assert.Throws<ArgumentException>(() => PerformanceSelection.Parse("all", "huge"));
  }

  [Fact]
  [Trait("Category", "Unit")]
  public void MedianParseResultAndMarkdownFormattingMatchContract()
  {
    IReadOnlyDictionary<string, double> medians = PerformanceRunner.Median(
    [
      new Dictionary<string, double> { ["p50_us"] = 120, ["calls"] = 200 },
      new Dictionary<string, double> { ["p50_us"] = 80, ["calls"] = 200 },
      new Dictionary<string, double> { ["p50_us"] = 100, ["calls"] = 200 }
    ]);
    Assert.Equal(100, medians["p50_us"]);

    PerformanceRow row = new("invoke-latency", "json");
    string sample = """{"client":"blood","protocol":"json","workload":"invoke-latency","scale":"quick","build_profile":"release","metrics":{"calls":200,"p50_us":95.5,"p99_us":180.0,"max_us":250.0,"warmup_calls":25,"warmup_ms":205.2,"cpu_us_per_op":12.3}}""";
    (IReadOnlyDictionary<string, double> metrics, string profile) = PerformanceRunner.ParseResult(sample, "blood", row, "quick");
    Assert.Equal("release", profile);
    Assert.Equal(95.5, metrics["p50_us"]);

    PerformanceEnvironment env = new("TestOS", "X64", 8, ".NET 10", "blood 0.0.19", "deadbeef");
    string md = PerformanceRunFile.FormatMarkdown("quick",
    [
      new PerformanceResult("blood->blood", "blood", "blood", "json", "invoke-latency", "quick", "release", metrics, [metrics], env)
    ]);
    Assert.Contains("| `invoke-latency` | `json` | `blood->blood` | p50 (us) | 95.50 |", md, StringComparison.Ordinal);
  }
}
