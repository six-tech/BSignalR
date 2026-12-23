using BSignalR.E2E.Tests.Infrastructure;
using Xunit.Abstractions;

namespace BSignalR.E2E.Tests.Performance;

/// <summary>
/// Runs the selected performance workloads across all four server×client pairings
/// (<c>dotnet-&gt;dotnet</c>, <c>blood-&gt;blood</c>, <c>blood-&gt;dotnet</c>, <c>dotnet-&gt;blood</c>)
/// orchestrated by Aspire, writing <c>artifacts-temp/perf/comparison-&lt;scale&gt;.{json,md}</c>.
/// When <c>BSIGNALR_PERF_WORKLOADS</c> is unset, returns cleanly without launching Aspire.
/// </summary>
[Collection(AspireTestGroup.Name)]
public sealed class PerformanceTests(AspireEnvironment environment, ITestOutputHelper output)
{
  const string _disabledRow = "disabled";
  const string _selectionError = "selection-error: ";

  /// <summary>Gets one row per selected workload and protocol, or a no-op row when unset.</summary>
  public static TheoryData<string> SelectedRows()
  {
    TheoryData<string> rows = [];
    PerformanceSelection? selection = PerformanceSelection.TryFromEnvironment(out string? error);
    if (error is not null)
    {
      rows.Add(_selectionError + error);
      return rows;
    }

    if (selection is null)
    {
      rows.Add(_disabledRow);
      return rows;
    }

    foreach (PerformanceRow row in selection.Rows())
    {
      rows.Add(row.Id);
    }

    return rows;
  }

  [Theory]
  [Trait("Category", "Performance")]
  [MemberData(nameof(SelectedRows))]
  public async Task Workload(string row)
  {
    if (string.Equals(row, _disabledRow, StringComparison.Ordinal))
    {
      output.WriteLine($"{PerformanceSelection.WorkloadsVariable} is unset; skipping performance run.");
      return;
    }

    Assert.False(row.StartsWith(_selectionError, StringComparison.Ordinal), row);
    PerformanceRow selected = PerformanceRow.Parse(row);
    string scale = PerformanceSelection.FromEnvironment().Scale;
    IReadOnlyList<PerformanceResult> results = await PerformanceRunner.RunAsync(
      environment,
      selected,
      scale,
      CancellationToken.None);

    string markdown = await PerformanceRunFile.AddAsync(environment.RepositoryRoot, scale, results);
    output.WriteLine(markdown);

    Assert.Equal(
      PerformanceSelection.Pairings.Select(pairing => pairing.Id),
      results.Select(result => result.Pairing));
    foreach (PerformanceResult result in results)
    {
      Assert.Equal("release", result.BuildProfile);
      Assert.Equal(PerformanceRunner.Rounds, result.Rounds.Count);
      Assert.All(
        PerformanceRunner.ExpectedMetrics[selected.Workload],
        metric => Assert.True(
          PerformanceRunner.IsValidMetric(metric, result.Metrics[metric]),
          $"{result.Pairing} {metric}={result.Metrics[metric]}"));
    }
  }
}
