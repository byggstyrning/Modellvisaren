using System;
using System.Globalization;
using Windows.Storage;

namespace Modellvisaren.Services;

/// <summary>The language choice in the settings.</summary>
public enum AppLanguage
{
    Swedish,
    English,
}

/// <summary>
/// The language of the app: Swedish or English, chosen by the user.
///
/// <para>
/// The texts stand as TWO STRINGS IN PLACE — <c>Lang.T("Kör", "Run")</c> in code
/// and <c>{loc:T Sv='Kör', En='Run'}</c> in XAML — instead of keys against a
/// resource file. The reason is maintenance: the sentences in this app often
/// explain why something is refused, and whoever rewrites a wording should see
/// both languages without having to look. A key catalogue also makes it quietly
/// possible to change the one text and leave the other with old content.
/// </para>
///
/// <para>
/// <see cref="Culture"/> follows the choice, not Windows. A number written "1,5"
/// in an English sentence is read as fifteen by an English speaker — the decimal
/// mark is part of the translation, not a system setting.
/// </para>
/// </summary>
public static class Lang
{
    private const string LanguageKey = "AppLanguage";

    /// <summary>
    /// The culture for Swedish texts. Decimal comma and ISO weekdays — the same
    /// as the app has always used.
    /// </summary>
    private static readonly CultureInfo SwedishCulture = CultureInfo.GetCultureInfo("sv-SE");

    /// <summary>
    /// The culture for English texts. en-GB and not en-US: the app is metric and
    /// European, and 2026-08-14 must not be readable as 8 April.
    /// </summary>
    private static readonly CultureInfo EnglishCulture = CultureInfo.GetCultureInfo("en-GB");

    private static AppLanguage _current = LoadSaved();

    /// <summary>Says so when the language has changed, so the window can redraw.</summary>
    public static event EventHandler? Changed;

    public static AppLanguage Current => _current;

    /// <summary>True when English applies. The short form code and XAML ask.</summary>
    public static bool IsEnglish => _current == AppLanguage.English;

    /// <summary>The culture that applies to numbers and dates in UI texts.</summary>
    public static CultureInfo Culture => IsEnglish ? EnglishCulture : SwedishCulture;

    /// <summary>The language code the viewer page is opened with ("sv" or "en").</summary>
    public static string Code => IsEnglish ? "en" : "sv";

    /// <summary>The sentence in the language that applies.</summary>
    public static string T(string sv, string en) => IsEnglish ? en : sv;

    /// <summary>
    /// The user's choice: save it and let it take effect at once. If the choice
    /// is the one already in force nothing happens — the pages must not be
    /// reloaded needlessly.
    /// </summary>
    public static void Change(AppLanguage language)
    {
        if (language == _current)
        {
            return;
        }
        _current = language;
        Save(language);
        Changed?.Invoke(null, EventArgs.Empty);
    }

    /// <summary>
    /// The language at the first start: Swedish if Windows is shown in Swedish,
    /// otherwise English.
    ///
    /// The app is built in Sweden but not for Swedes only.
    /// Always starting in Swedish would have left an English-speaking user with
    /// an app they cannot read until they have found the setting — and always
    /// starting in English would have swapped the language under the feet of
    /// every current user. The display language of Windows itself is the only
    /// answer that is right in both cases, and the choice can be overridden in
    /// the settings.
    /// </summary>
    private static AppLanguage LoadSaved()
    {
        try
        {
            if (ApplicationData.Current.LocalSettings.Values[LanguageKey] is string saved
                && Enum.TryParse(saved, out AppLanguage stored))
            {
                return stored;
            }
        }
        catch (Exception)
        {
            // Without package identity there is no storage. Then the system
            // language applies.
        }

        return FollowsWindows();
    }

    private static AppLanguage FollowsWindows()
    {
        try
        {
            return CultureInfo.CurrentUICulture.TwoLetterISOLanguageName
                .Equals("sv", StringComparison.OrdinalIgnoreCase)
                ? AppLanguage.Swedish
                : AppLanguage.English;
        }
        catch (Exception)
        {
            return AppLanguage.Swedish;
        }
    }

    private static void Save(AppLanguage language)
    {
        try
        {
            ApplicationData.Current.LocalSettings.Values[LanguageKey] = language.ToString();
        }
        catch (Exception)
        {
            // A choice that could not be saved still applies until the app is
            // closed — the same stance as the theme choice.
        }
    }
}
