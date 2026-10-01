using Microsoft.UI.Xaml.Markup;
using Modellvisaren.Services;

namespace Modellvisaren.Views;

/// <summary>
/// The language choice in XAML: <c>Text="{loc:T Sv='Analysera', En='Analyse'}"</c>.
/// Both languages stand on the line the text belongs to (see <see cref="Lang"/>).
/// Read ONCE, when the page is built: a language change rebuilds the frame
/// (MainWindow.OnLanguageChanged) instead of updating every control.
/// </summary>
[MarkupExtensionReturnType(ReturnType = typeof(string))]
public sealed class T : MarkupExtension
{
    public string Sv { get; set; } = string.Empty;

    public string En { get; set; } = string.Empty;

    protected override object ProvideValue() => Lang.T(Sv, En);
}
