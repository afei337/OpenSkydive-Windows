using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win.Settings;

/// <summary>"Add model" (a download link with an optional checksum) and "Add folder" (a model already on disk, used in place).</summary>
internal sealed partial class VoicePane
{
    TextBox? addName, addLink, addSum;

    void RenderAdd()
    {
        addHost.Children.Clear();
        if (filter is not (Filter.All or Filter.Local)) return;
        if (adding)
        {
            addName ??= WindowChrome.MakeMacTextField("", "Paraformer zh-en", 360);
            addLink ??= WindowChrome.MakeMacTextField("", "https://…/model.tar.bz2", 360);
            addSum ??= WindowChrome.MakeMacTextField("", Loc.T("Voice_Sha256"), 360);
            var buttons = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
            buttons.Children.Add(WindowChrome.MakeMacButton(Loc.T("Voice_Cancel"), () => { adding = false; RenderAdd(); }));
            buttons.Children.Add(WindowChrome.MakeMacButton(Loc.T("Voice_AddAndDownload"), async () =>
            {
                var link = addLink.Text.Trim();
                if (!link.StartsWith("http", StringComparison.OrdinalIgnoreCase)) return;
                if (await LocalVoiceModels.Shared.AddAsync(addName.Text.Trim(), link, addSum.Text.Trim()) is not null)
                {
                    adding = false;
                    addName.Text = addLink.Text = addSum.Text = "";
                    RenderAdd();
                }
            }));
            addHost.Children.Add(WindowChrome.MakeGroupedCard([
                WindowChrome.MakeLabeledRow(Loc.T("Voice_Name"), addName),
                WindowChrome.MakeLabeledRow(Loc.T("Voice_DownloadLink"), addLink),
                WindowChrome.MakeLabeledRow(Loc.T("Voice_Sha256"), addSum),
                buttons,
            ]));
        }
        else
        {
            var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, Margin = new Thickness(4, 2, 0, 0) };
            row.Children.Add(WindowChrome.MakeMacButton(Loc.T("Voice_AddModel"), () => { adding = true; RenderAdd(); }));
            row.Children.Add(WindowChrome.MakeMacButton(Loc.T("Voice_AddFolder"), ChooseFolder));
            addHost.Children.Add(row);
        }
        var r = LocalVoiceModels.Shared.List?.Runtime;
        footer.Text = r is { Size: > 0, Installed: false }
            ? Loc.Format("Voice_LocalFooterRuntime", VoiceParts.Megabytes(r.Size))
            : Loc.T("Voice_LocalFooter");
        addHost.Children.Add(footer);
    }

    /// <summary>A folder already on disk: the model is used where it is, never copied or deleted.</summary>
    async void ChooseFolder()
    {
        var picker = new Windows.Storage.Pickers.FolderPicker();
        picker.FileTypeFilter.Add("*");
        WinRT.Interop.InitializeWithWindow.Initialize(picker, WinRT.Interop.WindowNative.GetWindowHandle(owner));
        var folder = await picker.PickSingleFolderAsync();
        if (folder is null) return;
        await LocalVoiceModels.Shared.AddAsync(folder.Name, path: folder.Path);
    }
}
