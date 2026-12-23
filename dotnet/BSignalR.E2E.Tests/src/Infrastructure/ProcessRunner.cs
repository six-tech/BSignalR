using System.Diagnostics;
using System.Text;

namespace BSignalR.E2E.Tests.Infrastructure;

/// <summary>The captured outcome of one bounded child process.</summary>
public sealed record ProcessResult(int ExitCode, bool TimedOut, string StandardOutput, string StandardError)
{
  public string CombinedOutput => $"{StandardOutput}\n{StandardError}";

  public bool Succeeded => !TimedOut && ExitCode == 0;
}

/// <summary>A child-process invocation.</summary>
public sealed record ProcessCommand(string FileName, IReadOnlyList<string> Arguments, string WorkingDirectory)
{
  public IReadOnlyDictionary<string, string> Environment { get; init; } = new Dictionary<string, string>(StringComparer.Ordinal);

  public bool IsolateFromProxy { get; init; }

  public string Display => Redaction.Redact($"{FileName} {string.Join(' ', Arguments)}");
}

/// <summary>Runs child processes with a hard timeout and process-tree cleanup.</summary>
public static class ProcessRunner
{
  static readonly string[] _proxyVariables =
  [
    "http_proxy", "HTTP_PROXY", "https_proxy", "HTTPS_PROXY", "all_proxy", "ALL_PROXY",
    "no_proxy", "NO_PROXY", "GATEWAY_INTERFACE"
  ];

  public static async Task<ProcessResult> RunAsync(
    ProcessCommand command,
    TimeSpan timeout,
    CancellationToken cancellationToken = default)
  {
    ProcessStartInfo startInfo = new(command.FileName)
    {
      WorkingDirectory = command.WorkingDirectory,
      UseShellExecute = false,
      CreateNoWindow = true,
      RedirectStandardOutput = true,
      RedirectStandardError = true,
      StandardOutputEncoding = Encoding.UTF8,
      StandardErrorEncoding = Encoding.UTF8
    };
    foreach (string argument in command.Arguments)
    {
      startInfo.ArgumentList.Add(argument);
    }

    if (command.IsolateFromProxy)
    {
      foreach (string variable in _proxyVariables)
      {
        startInfo.Environment.Remove(variable);
      }
    }

    foreach ((string key, string value) in command.Environment)
    {
      startInfo.Environment[key] = value;
    }

    startInfo.Environment["NO_COLOR"] = "1";
    startInfo.Environment["FORCE_COLOR"] = "0";

    using Process process = new() { StartInfo = startInfo, EnableRaisingEvents = true };
    TaskCompletionSource exited = new(TaskCreationOptions.RunContinuationsAsynchronously);
    process.Exited += (_, _) => exited.TrySetResult();
    StringBuilder output = new();
    StringBuilder error = new();
    TaskCompletionSource outputClosed = new(TaskCreationOptions.RunContinuationsAsynchronously);
    TaskCompletionSource errorClosed = new(TaskCreationOptions.RunContinuationsAsynchronously);
    process.OutputDataReceived += (_, line) => Append(output, line.Data, outputClosed);
    process.ErrorDataReceived += (_, line) => Append(error, line.Data, errorClosed);

    if (!process.Start())
    {
      throw new InvalidOperationException($"Failed to start {command.Display}");
    }

    process.BeginOutputReadLine();
    process.BeginErrorReadLine();
    using CancellationTokenSource bound = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
    bound.CancelAfter(timeout);

    bool timedOut = false;
    try
    {
      await exited.Task.WaitAsync(bound.Token);
    }
    catch (OperationCanceledException)
    {
      timedOut = true;
      KillTree(process);
      await Task.WhenAny(exited.Task, Task.Delay(TimeSpan.FromSeconds(15), CancellationToken.None));
    }

    await Task.WhenAny(Task.WhenAll(outputClosed.Task, errorClosed.Task), Task.Delay(TimeSpan.FromSeconds(5), CancellationToken.None));
    lock (output)
    {
      lock (error)
      {
        return new ProcessResult(
          timedOut || !process.HasExited ? 124 : process.ExitCode,
          timedOut,
          output.ToString(),
          error.ToString());
      }
    }
  }

  static void KillTree(Process process)
  {
    try
    {
      if (!process.HasExited)
      {
        process.Kill(entireProcessTree: true);
      }
    }
    catch (InvalidOperationException)
    {
    }
    catch (System.ComponentModel.Win32Exception)
    {
    }
  }

  static void Append(StringBuilder target, string? line, TaskCompletionSource closed)
  {
    if (line is null)
    {
      closed.TrySetResult();
      return;
    }

    lock (target)
    {
      target.AppendLine(line);
    }
  }
}
