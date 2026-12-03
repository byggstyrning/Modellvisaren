using System;
using Windows.Storage;

namespace Modellvisaren.Services;

/// <summary>
/// What the model view is to show, as the user has decided it. Ported from
/// Koordinatverktyget's ViewerSettings.
///
/// The view decides nothing (see <see cref="Views.ModelViewer"/>), so a choice
/// about what is drawn is stored on this side and sent to the page.
///
/// Stored in <c>LocalSettings</c>, like the language choice (see
/// <see cref="Lang"/>) and for the same reasons: it survives an update, it does
/// not survive an uninstall, and without package identity there is no storage
/// at all — in which case the choice still applies until the app is closed.
/// </summary>
public static class ViewerSettings
{
    private const string SpacesKey = "viewer.showSpaces";
    private const string ZonesKey = "viewer.showZones";

    /// <summary>
    /// Raised when a choice changes, so a view that is already open follows
    /// along. The model page passes it on to the viewer.
    /// </summary>
    public static event EventHandler? Changed;

    private static bool? _showSpaces;
    private static bool? _showZones;

    /// <summary>
    /// Whether IfcSpace is drawn.
    ///
    /// OFF unless it has been turned on, and that is a decision rather than an
    /// oversight. A space is a volume and not a thing: a room, a shaft, a
    /// storey, written into the file as a solid box the size of the space it
    /// describes. Drawn, it swallows the building it belongs to, and a click
    /// meant for a wall lands on the room in front of it.
    /// </summary>
    public static bool ShowSpaces
    {
        get
        {
            _showSpaces ??= Load(SpacesKey, false);
            return _showSpaces.Value;
        }
        set
        {
            if (ShowSpaces == value)
            {
                return;
            }
            _showSpaces = value;
            Save(SpacesKey, value);
            Changed?.Invoke(null, EventArgs.Empty);
        }
    }

    /// <summary>
    /// Whether IfcSpatialZone is drawn (takt zones, fire compartments).
    /// OFF unless turned on, for the same reason as spaces: a zone is a box
    /// around everything inside it, and takes the clicks meant for that.
    /// </summary>
    public static bool ShowZones
    {
        get
        {
            _showZones ??= Load(ZonesKey, false);
            return _showZones.Value;
        }
        set
        {
            if (ShowZones == value)
            {
                return;
            }
            _showZones = value;
            Save(ZonesKey, value);
            Changed?.Invoke(null, EventArgs.Empty);
        }
    }

    private static bool Load(string key, bool fallback)
    {
        try
        {
            if (ApplicationData.Current.LocalSettings.Values[key] is bool saved)
            {
                return saved;
            }
        }
        catch (Exception)
        {
            // Without package identity there is no storage, and then the
            // default applies for as long as the app runs.
        }
        return fallback;
    }

    private static void Save(string key, bool value)
    {
        try
        {
            ApplicationData.Current.LocalSettings.Values[key] = value;
        }
        catch (Exception)
        {
            // A choice that could not be saved still applies until the app is
            // closed — the same stance as the language and the theme.
        }
    }
}
