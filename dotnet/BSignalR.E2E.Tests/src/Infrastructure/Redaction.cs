using System.Text.RegularExpressions;

namespace BSignalR.E2E.Tests.Infrastructure;

/// <summary>Redacts credentials from diagnostics and bounds their length.</summary>
public static partial class Redaction
{
  public const int MaximumCharacters = 32 * 1024;

  public static string Redact(string? value)
  {
    if (string.IsNullOrEmpty(value))
    {
      return string.Empty;
    }

    string redacted = AccessToken().Replace(value, "$1[REDACTED]");
    redacted = JsonAccessToken().Replace(redacted, "$1[REDACTED]");
    redacted = AuthorizationHeader().Replace(redacted, "$1[REDACTED]");
    redacted = UrlUserInfo().Replace(redacted, "$1[REDACTED]@");
    return BearerToken().Replace(redacted, "$1[REDACTED]");
  }

  public static string SafeTail(string? value, int maximum = MaximumCharacters)
  {
    string redacted = Redact(value);
    return redacted.Length <= maximum ? redacted : redacted[^maximum..];
  }

  [GeneratedRegex(@"(?i)(access_token=)[^&\s""']+")]
  private static partial Regex AccessToken();

  [GeneratedRegex(@"(?i)(""access_?token""\s*:\s*"")[^""]*")]
  private static partial Regex JsonAccessToken();

  [GeneratedRegex(@"(?i)(authorization""?\s*[:=]\s*""?)[^\r\n""]+")]
  private static partial Regex AuthorizationHeader();

  [GeneratedRegex(@"(?i)(bearer\s+)[A-Za-z0-9._~+/=-]+")]
  private static partial Regex BearerToken();

  [GeneratedRegex(@"(?i)([a-z][a-z0-9+.-]*://)[^/\s@:'""]+:[^/\s@'""]+@")]
  private static partial Regex UrlUserInfo();
}
