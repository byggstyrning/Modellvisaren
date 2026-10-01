using Microsoft.UI.Xaml.Controls;
using Modellvisaren.Services;

namespace Modellvisaren.Views;

public sealed partial class AboutPage : Page
{
    public AboutPage()
    {
        InitializeComponent();
        VersionText.Text = Lang.T("version ", "version ") + MainWindow.AppVersion;
    }
}
