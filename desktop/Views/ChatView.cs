using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media.Imaging;
using LocalAIDev.Core;
using Microsoft.Win32;

namespace LocalAIDev.Views
{
    public sealed class ChatView : UserControl
    {
        private readonly MainWindow _win;
        private int? _chatId;
        private JsonObject? _chat;
        private bool _busy;
        public bool IsBusy => _busy;
        private bool _wantTempMode;
        private readonly List<string> _attached = new List<string>();

        private readonly ComboBox _modelCombo;
        private readonly Button _tempIconBtn;
        private readonly Border _tempBanner;
        private readonly Border _relayBanner;
        private readonly TextBlock _relayText;
        private readonly ScrollViewer _scroll;
        private readonly StackPanel _msgList;
        private readonly WrapPanel _chipHost;
        private readonly TextBlock _visionNote;
        private readonly TextBox _input;
        private readonly Button _sendBtn;
        private bool _suppressCombo;

        public ChatView(MainWindow win)
        {
            _win = win;
            AllowDrop = true;
            DragOver += OnDragOver;
            Drop += OnDrop;

            var root = new DockPanel();

            // Лаконичная прозрачная верхняя строка без отдельного топбара и разделительной линии
            var bar = new Border
            {
                Background = System.Windows.Media.Brushes.Transparent,
                BorderThickness = new Thickness(0),
                Padding = new Thickness(20, 8, 140, 4),
                MinHeight = 46,
            };

            var barDock = new DockPanel();
            var rightBtns = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
            System.Windows.Shell.WindowChrome.SetIsHitTestVisibleInChrome(rightBtns, true);
            DockPanel.SetDock(rightBtns, Dock.Right);

            // Иконка временного чата (как в ChatGPT — переключение режима внутри чата)
            _tempIconBtn = new Button
            {
                Width = 34, Height = 32, Padding = new Thickness(0), Margin = new Thickness(0, 0, 8, 0),
                Cursor = Cursors.Hand,
                ToolTip = "Временный чат (вкл/выкл режим без сохранения после сессии)",
                Content = UiKit.Icon(Icons.Clock, 16, "MutedBrush"),
            };
            _tempIconBtn.SetResourceReference(FrameworkElement.StyleProperty, "GhostBtnStyle");
            _tempIconBtn.Click += async (_, _) => await ToggleTempModeAsync();

            var expBtn = UiKit.SmallButton("Экспорт");
            expBtn.SetResourceReference(FrameworkElement.StyleProperty, "GhostBtnStyle");
            expBtn.Margin = new Thickness(0, 0, 4, 0);
            expBtn.Click += async (_, _) => await ExportChatAsync();

            var delBtn = new Button
            {
                Width = 34, Height = 32, Padding = new Thickness(0),
                Cursor = Cursors.Hand,
                ToolTip = "Удалить чат",
                Content = UiKit.Icon(Icons.Trash, 16, "BadBrush"),
            };
            delBtn.SetResourceReference(FrameworkElement.StyleProperty, "GhostBtnStyle");
            delBtn.Click += async (_, _) => await DeleteChatAsync();

            rightBtns.Children.Add(_tempIconBtn);
            rightBtns.Children.Add(expBtn);
            rightBtns.Children.Add(delBtn);
            barDock.Children.Add(rightBtns);

            _modelCombo = UiKit.Combo(); _modelCombo.Width = 260;
            System.Windows.Shell.WindowChrome.SetIsHitTestVisibleInChrome(_modelCombo, true);
            _modelCombo.ToolTip = "Модель для этого чата";
            _modelCombo.HorizontalAlignment = HorizontalAlignment.Left;
            _modelCombo.SelectionChanged += async (_, _) => await SaveChatMetaAsync();
            barDock.Children.Add(_modelCombo);

            bar.Child = barDock;
            DockPanel.SetDock(bar, Dock.Top);
            root.Children.Add(bar);

            // Плашка временного чата
            _tempBanner = new Border
            {
                BorderThickness = new Thickness(0, 0, 0, 1),
                Padding = new Thickness(20, 7, 20, 7),
                Visibility = Visibility.Collapsed,
            };
            _tempBanner.SetResourceReference(Border.BackgroundProperty, "Panel2Brush");
            _tempBanner.SetResourceReference(Border.BorderBrushProperty, "LineBrush");
            var tempRow = new DockPanel();
            var wipeBtn = UiKit.SmallButton("Стереть сейчас", "danger");
            wipeBtn.Click += async (_, _) => await DeleteChatAsync();
            DockPanel.SetDock(wipeBtn, Dock.Right);
            tempRow.Children.Add(wipeBtn);
            tempRow.Children.Add(UiKit.Muted("Временный чат: не сохраняется после перезапуска и стирается в один клик."));
            _tempBanner.Child = tempRow;
            DockPanel.SetDock(_tempBanner, Dock.Top);
            root.Children.Add(_tempBanner);

            // Плашка эстафеты моделей зрения в VRAM
            _relayBanner = new Border
            {
                BorderThickness = new Thickness(0, 0, 0, 1),
                Padding = new Thickness(20, 7, 20, 7),
                Visibility = Visibility.Collapsed,
            };
            _relayBanner.SetResourceReference(Border.BackgroundProperty, "Panel2Brush");
            _relayBanner.SetResourceReference(Border.BorderBrushProperty, "AccentBrush");
            _relayText = new TextBlock { FontSize = 12.5 };
            _relayText.SetResourceReference(TextBlock.ForegroundProperty, "AccentBrush");
            _relayBanner.Child = _relayText;
            DockPanel.SetDock(_relayBanner, Dock.Top);
            root.Children.Add(_relayBanner);

            // Нижнее поле ввода сообщения с поддержкой Ctrl+V скриншотов и Drag & Drop
            var compWrap = new Border { Padding = new Thickness(22, 10, 22, 16) };
            var compCard = new Border
            {
                MaxWidth = 860, CornerRadius = new CornerRadius(14), BorderThickness = new Thickness(1),
                Padding = new Thickness(12, 10, 12, 10),
                Effect = new System.Windows.Media.Effects.DropShadowEffect { BlurRadius = 12, ShadowDepth = 2, Opacity = 0.16, Direction = 270, Color = System.Windows.Media.Colors.Black },
            };
            compCard.SetResourceReference(Border.BackgroundProperty, "PanelGradBrush");
            compCard.SetResourceReference(Border.BorderBrushProperty, "LineBrush");

            var compStack = new StackPanel();
            _chipHost = new WrapPanel { Margin = new Thickness(0, 0, 0, 4) };
            _visionNote = new TextBlock { FontSize = 12, Margin = new Thickness(0, 0, 0, 6), Visibility = Visibility.Collapsed, TextWrapping = TextWrapping.Wrap };
            _visionNote.SetResourceReference(TextBlock.ForegroundProperty, "WarnBrush");

            var inputDock = new DockPanel();
            var clipBtn = new Button
            {
                Width = 38, Height = 38, Padding = new Thickness(0), Margin = new Thickness(0, 0, 8, 0),
                Cursor = Cursors.Hand, VerticalAlignment = VerticalAlignment.Bottom,
                ToolTip = "Прикрепить фото или файл (также работают Drag & Drop и Ctrl+V скриншота)",
                Content = UiKit.Icon(Icons.Clip, 18, "MutedBrush"),
            };
            clipBtn.SetResourceReference(FrameworkElement.StyleProperty, "FlatBtnStyle");
            clipBtn.Click += async (_, _) => await PickFilesAsync();
            DockPanel.SetDock(clipBtn, Dock.Left);

            _sendBtn = UiKit.ActionButton("Отправить", "primary");
            _sendBtn.MinWidth = 106;
            _sendBtn.Height = 38;
            _sendBtn.VerticalAlignment = VerticalAlignment.Bottom;
            _sendBtn.Margin = new Thickness(8, 0, 0, 0);
            _sendBtn.Click += async (_, _) => await SendOrStopAsync();
            DockPanel.SetDock(_sendBtn, Dock.Right);

            _input = UiKit.InputBox("", multiline: true, minHeight: 38);
            _input.MaxHeight = 170;
            _input.PreviewKeyDown += OnInputKeyDown;
            DataObject.AddPastingHandler(_input, OnPasteClipboard);

            inputDock.Children.Add(clipBtn);
            inputDock.Children.Add(_sendBtn);
            inputDock.Children.Add(_input);

            compStack.Children.Add(_chipHost);
            compStack.Children.Add(_visionNote);
            compStack.Children.Add(inputDock);
            compCard.Child = compStack;
            compWrap.Child = compCard;
            DockPanel.SetDock(compWrap, Dock.Bottom);
            root.Children.Add(compWrap);

            // Лента сообщений
            _msgList = new StackPanel { MaxWidth = 860, Margin = new Thickness(24, 14, 24, 14) };
            _scroll = new ScrollViewer { VerticalScrollBarVisibility = ScrollBarVisibility.Auto, Content = _msgList };
            root.Children.Add(_scroll);

            Content = root;
        }

        public async Task StartDraftAsync(bool ephemeral)
        {
            _chatId = null;
            _chat = null;
            _busy = false;
            _wantTempMode = ephemeral;
            _attached.Clear();
            PaintChips();
            UpdateTempVisuals(ephemeral);
            UpdateSendButton();
            RenderMessages(new JsonArray());
            try
            {
                var modelsObj = await _win.Api.GetAsync("/api/models") as JsonObject;
                PopulateModelSelector(modelsObj);
            }
            catch { }
            _input.Focus();
        }

        private Task ToggleTempModeAsync()
        {
            if (!_chatId.HasValue)
            {
                _wantTempMode = !_wantTempMode;
                UpdateTempVisuals(_wantTempMode);
                return Task.CompletedTask;
            }
            bool currentlyTemp = (_chat?["ephemeral"]?.GetValue<int>() ?? 0) == 1;
            _win.StartNewChatDraft(!currentlyTemp);
            return Task.CompletedTask;
        }

        private void UpdateTempVisuals(bool isTemp)
        {
            _tempBanner.Visibility = isTemp ? Visibility.Visible : Visibility.Collapsed;
            _tempIconBtn.Content = UiKit.Icon(Icons.Clock, 16, isTemp ? "AccentBrush" : "MutedBrush");
            _tempIconBtn.SetResourceReference(Border.BorderBrushProperty, isTemp ? "AccentBrush" : "LineBrush");
        }

        public async Task LoadAsync(int? chatId)
        {
            try
            {
                if (!chatId.HasValue)
                {
                    var firstReg = _win.Chats.OfType<JsonObject>().FirstOrDefault(c => (c["ephemeral"]?.GetValue<int>() ?? 0) == 0);
                    chatId = firstReg?["id"]?.GetValue<int>();
                }

                _attached.Clear();
                PaintChips();

                var modelsTask = _win.Api.GetAsync("/api/models");
                if (!chatId.HasValue)
                {
                    _chatId = null;
                    _chat = null;
                    _busy = false;
                    await modelsTask;
                    PopulateModelSelector(modelsTask.Result as JsonObject);
                    UpdateTempVisuals(_wantTempMode);
                    RenderMessages(new JsonArray());
                    UpdateSendButton();
                    return;
                }

                _chatId = chatId;
                var detailTask = _win.Api.GetAsync("/api/chats/" + chatId.Value);
                await Task.WhenAll(detailTask, modelsTask);

                var detail = detailTask.Result as JsonObject;
                if (detail == null) return;
                _chat = detail["chat"] as JsonObject;
                _busy = detail["busy"]?.GetValue<bool>() ?? false;

                bool isTemp = (_chat?["ephemeral"]?.GetValue<int>() ?? 0) == 1;
                _wantTempMode = isTemp;
                UpdateTempVisuals(isTemp);

                PopulateModelSelector(modelsTask.Result as JsonObject);
                RenderMessages(detail["messages"] as JsonArray ?? new JsonArray());
                UpdateSendButton();
            }
            catch (Exception ex) { _win.ShowToast(ex.Message, true); }
        }

        public async Task ReloadCurrentIfMatchesAsync()
        {
            if (_chatId.HasValue && !_busy) await LoadAsync(_chatId);
        }

        private void PopulateModelSelector(JsonObject? modelsObj)
        {
            _suppressCombo = true;
            try
            {
                _modelCombo.Items.Clear();
                string defModel = _win.State?["settings"]?["chat_model"]?.GetValue<string>() ?? "";
                if (string.IsNullOrEmpty(defModel)) defModel = _win.State?["settings"]?["model"]?.GetValue<string>() ?? "qwen3:8b";
                _modelCombo.Items.Add(new ComboBoxItem { Content = $"По умолчанию ({defModel})", Tag = "" });

                string curModel = _chat?["model"]?.GetValue<string>() ?? "";
                int selM = 0, idx = 1;
                foreach (var m in (modelsObj?["models"] as JsonArray ?? new JsonArray()).OfType<JsonObject>())
                {
                    var name = m["name"]?.GetValue<string>() ?? "";
                    _modelCombo.Items.Add(new ComboBoxItem { Content = name, Tag = name });
                    if (name == curModel) selM = idx;
                    idx++;
                }
                _modelCombo.SelectedIndex = selM;
            }
            finally { _suppressCombo = false; }
        }

        private async Task SaveChatMetaAsync()
        {
            if (_suppressCombo || !_chatId.HasValue) return;
            string m = (_modelCombo.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? "";
            try { await _win.Api.PutAsync("/api/chats/" + _chatId.Value, new { model = m }); }
            catch (Exception ex) { _win.ShowToast(ex.Message, true); }
        }

        private void RenderMessages(JsonArray msgs)
        {
            _msgList.Children.Clear();
            if (msgs.Count == 0)
            {
                var emp = UiKit.Muted("Напишите сообщение модели или вставьте скриншот из буфера (Ctrl+V). Enter — отправить, Shift+Enter — новая строка.", 13.5);
                emp.HorizontalAlignment = HorizontalAlignment.Center;
                emp.Margin = new Thickness(0, 80, 0, 0);
                _msgList.Children.Add(emp);
                return;
            }
            foreach (var m in msgs.OfType<JsonObject>())
            {
                string role = m["role"]?.GetValue<string>() ?? "assistant";
                string content = m["content"]?.GetValue<string>() ?? "";
                JsonObject? meta = null;
                try { meta = JsonNode.Parse(m["meta"]?.GetValue<string>() ?? "{}") as JsonObject; } catch { }
                _msgList.Children.Add(BuildMessageBubble(role, content, meta));
            }
            _scroll.ScrollToEnd();
        }

        private FrameworkElement BuildMessageBubble(string role, string content, JsonObject? meta)
        {
            bool isUser = role == "user";
            var bubble = new Border
            {
                CornerRadius = isUser ? new CornerRadius(14, 14, 4, 14) : new CornerRadius(10),
                BorderThickness = new Thickness(isUser ? 1 : 0),
                Padding = isUser ? new Thickness(14, 10, 14, 10) : new Thickness(4, 6, 4, 10),
                Margin = new Thickness(isUser ? 100 : 0, 0, 0, 12),
                HorizontalAlignment = isUser ? HorizontalAlignment.Right : HorizontalAlignment.Stretch,
            };
            if (isUser)
            {
                bubble.SetResourceReference(Border.BackgroundProperty, "PanelGradBrush");
                bubble.SetResourceReference(Border.BorderBrushProperty, "LineBrush");
            }

            var sp = new StackPanel();
            if (!isUser)
            {
                var parts = new List<string> { "Модель" };
                var mn = meta?["model"]?.GetValue<string>();
                if (!string.IsNullOrEmpty(mn)) parts.Add(mn!);
                var tps = meta?["tps"]?.ToString();
                if (!string.IsNullOrEmpty(tps)) parts.Add(tps + " ток/с");
                int cont = meta?["cont"]?.GetValue<int>() ?? 0;
                if (cont > 0) parts.Add($"дописано ×{cont}");
                sp.Children.Add(UiKit.Muted(string.Join(" · ", parts), 11.5));
            }

            sp.Children.Add(MarkdownRenderer.Render(content));

            if (meta?["files"] is JsonArray files && files.Count > 0)
            {
                var wp = new WrapPanel { Margin = new Thickness(0, 6, 0, 0) };
                foreach (var f in files)
                    wp.Children.Add(UiKit.Badge(f?.GetValue<string>() ?? "файл", "MutedBrush"));
                sp.Children.Add(wp);
            }
            if (meta?["notes"] is JsonArray notes && notes.Count > 0)
            {
                foreach (var n in notes)
                {
                    var nt = new TextBlock { Text = n?.GetValue<string>() ?? "", FontSize = 12, Margin = new Thickness(0, 4, 0, 0), TextWrapping = TextWrapping.Wrap };
                    nt.SetResourceReference(TextBlock.ForegroundProperty, "WarnBrush");
                    sp.Children.Add(nt);
                }
            }

            bubble.Child = sp;
            return bubble;
        }

        public async Task OnChatSseAsync(JsonObject ev)
        {
            int cid = ev["chat_id"]?.GetValue<int>() ?? 0;
            if (!_chatId.HasValue || cid != _chatId.Value) return;
            if (ev["done"]?.GetValue<bool>() == true)
            {
                _relayBanner.Visibility = Visibility.Collapsed;
                await LoadAsync(_chatId);
                _win.UpdateModelStatusIndicator();
                return;
            }
            var text = ev["text"]?.GetValue<string>() ?? "";
            if (_busy && _msgList.Children.Count > 0 && _msgList.Children[^1] is Border last && last.Child is StackPanel sp && sp.Children.Count >= 2)
            {
                sp.Children[1] = MarkdownRenderer.Render(text);
                _scroll.ScrollToEnd();
            }
        }

        public void OnRelayStage(JsonObject ev)
        {
            string st = ev["stage"]?.GetValue<string>() ?? "";
            string vm = ev["visionModel"]?.GetValue<string>() ?? "";
            string mm = ev["mainModel"]?.GetValue<string>() ?? "";
            if (st == "unload_main")
            {
                _relayText.Text = $"Эстафета памяти: выгружаю {mm} из VRAM → готовлю модель зрения {vm}…";
                _relayBanner.Visibility = Visibility.Visible;
            }
            else if (st == "analyze")
            {
                _relayText.Text = $"Модель зрения {vm} анализирует изображение и ищет ошибки…";
                _relayBanner.Visibility = Visibility.Visible;
            }
            else if (st == "reload_main")
            {
                _relayText.Text = $"Модель зрения выгружена из памяти → возвращаю {mm}…";
                _relayBanner.Visibility = Visibility.Visible;
            }
        }

        private void UpdateSendButton()
        {
            _sendBtn.Content = _busy ? "Остановить" : "Отправить";
            _sendBtn.SetResourceReference(FrameworkElement.StyleProperty, _busy ? "DangerBtnStyle" : "PrimaryBtnStyle");
        }

        private void OnInputKeyDown(object sender, KeyEventArgs e)
        {
            if (e.Key == Key.Enter && (Keyboard.Modifiers & ModifierKeys.Shift) == 0)
            {
                e.Handled = true;
                if (!_busy) _ = SendOrStopAsync();
            }
        }

        private async Task<int> EnsureChatCreatedAsync()
        {
            if (_chatId.HasValue) return _chatId.Value;
            string m = (_modelCombo.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? "";
            var r = await _win.Api.PostAsync("/api/chats", new { ephemeral = _wantTempMode, model = m });
            int id = r?["id"]?.GetValue<int>() ?? 0;
            _chatId = id;
            await _win.RefreshGlobalAsync();
            return id;
        }

        private async Task SendOrStopAsync()
        {
            if (_busy && _chatId.HasValue)
            {
                try { await _win.Api.PostAsync($"/api/chats/{_chatId.Value}/stop"); } catch { }
                return;
            }
            string text = _input.Text.Trim();
            if (string.IsNullOrEmpty(text) && _attached.Count == 0) return;

            int cid = await EnsureChatCreatedAsync();
            var files = _attached.ToArray();
            _input.Text = "";
            _attached.Clear();
            PaintChips();

            if (_msgList.Children.Count == 1 && _msgList.Children[0] is TextBlock)
                _msgList.Children.Clear();

            var uMeta = new JsonObject { ["files"] = new JsonArray(files.Select(f => (JsonNode)f).ToArray()) };
            _msgList.Children.Add(BuildMessageBubble("user", string.IsNullOrEmpty(text) ? "(см. вложения)" : text, uMeta));
            _msgList.Children.Add(BuildMessageBubble("assistant", "…", null));
            _scroll.ScrollToEnd();

            _busy = true;
            UpdateSendButton();
            _win.UpdateModelStatusIndicator();
            try
            {
                await _win.Api.PostAsync($"/api/chats/{cid}/send", new { text, files });
            }
            catch (Exception ex)
            {
                _busy = false;
                UpdateSendButton();
                _win.UpdateModelStatusIndicator();
                _win.ShowToast(ex.Message, true);
                await LoadAsync(_chatId);
            }
        }

        private async Task PickFilesAsync()
        {
            var dlg = new OpenFileDialog { Multiselect = true, Title = "Прикрепить файлы или изображения" };
            if (dlg.ShowDialog(_win) == true)
            {
                foreach (var f in dlg.FileNames)
                    await UploadAttachmentPathAsync(f);
            }
        }

        private void OnDragOver(object sender, DragEventArgs e)
        {
            e.Effects = e.Data.GetDataPresent(DataFormats.FileDrop) ? DragDropEffects.Copy : DragDropEffects.None;
            e.Handled = true;
        }

        private async void OnDrop(object sender, DragEventArgs e)
        {
            if (!e.Data.GetDataPresent(DataFormats.FileDrop)) return;
            if (e.Data.GetData(DataFormats.FileDrop) is string[] files)
            {
                foreach (var f in files)
                    await UploadAttachmentPathAsync(f);
            }
        }

        private async void OnPasteClipboard(object sender, DataObjectPastingEventArgs e)
        {
            if (Clipboard.ContainsImage())
            {
                e.CancelCommand();
                try
                {
                    var img = Clipboard.GetImage();
                    if (img == null) return;
                    var enc = new PngBitmapEncoder();
                    enc.Frames.Add(BitmapFrame.Create(img));
                    using var ms = new MemoryStream();
                    enc.Save(ms);
                    await UploadAttachmentBytesAsync("screenshot.png", ms.ToArray());
                }
                catch (Exception ex) { _win.ShowToast("Ошибка вставки скриншота: " + ex.Message, true); }
            }
            else if (Clipboard.ContainsFileDropList())
            {
                e.CancelCommand();
                foreach (string? f in Clipboard.GetFileDropList())
                    if (!string.IsNullOrEmpty(f)) await UploadAttachmentPathAsync(f!);
            }
        }

        private async Task UploadAttachmentPathAsync(string path)
        {
            var fi = new FileInfo(path);
            if (!fi.Exists) return;
            if (fi.Length > 8 * 1024 * 1024) { _win.ShowToast($"Файл «{fi.Name}» больше 8 МБ", true); return; }
            await UploadAttachmentBytesAsync(fi.Name, await File.ReadAllBytesAsync(path));
        }

        private async Task UploadAttachmentBytesAsync(string name, byte[] bytes)
        {
            if (_attached.Count >= 10) { _win.ShowToast("Не более 10 вложений за раз", true); return; }
            try
            {
                int cid = await EnsureChatCreatedAsync();
                var r = await _win.Api.PostAsync($"/api/chats/{cid}/attach", new { name, data = Convert.ToBase64String(bytes) });
                string saved = r?["name"]?.GetValue<string>() ?? name;
                _attached.Add(saved);
                PaintChips();
                if (r?["image"]?.GetValue<bool>() == true)
                    await CheckVisionCapabilityAsync();
            }
            catch (Exception ex) { _win.ShowToast(ex.Message, true); }
        }

        private async Task CheckVisionCapabilityAsync()
        {
            try
            {
                string m = (_modelCombo.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? "";
                var v = await _win.Api.GetAsync("/api/vision" + (string.IsNullOrEmpty(m) ? "" : "?model=" + Uri.EscapeDataString(m)));
                bool hasVis = v?["vision"]?.GetValue<bool>() ?? false;
                string helper = v?["helper"]?.GetValue<string>() ?? "";
                if (hasVis) _visionNote.Visibility = Visibility.Collapsed;
                else if (!string.IsNullOrEmpty(helper))
                {
                    _visionNote.Text = $"Эстафета зрения активна: фото сначала проанализирует «{helper}», затем она выгрузится из памяти и ответит основная модель.";
                    _visionNote.Visibility = Visibility.Visible;
                }
                else
                {
                    _visionNote.Text = "У выбранной модели нет зрения и не задана «Модель для изображений» (раздел «Модели и параметры»). Если установлена vision-модель, она подхватится автоматически.";
                    _visionNote.Visibility = Visibility.Visible;
                }
            }
            catch { }
        }

        private void PaintChips()
        {
            _chipHost.Children.Clear();
            if (_attached.Count == 0) _visionNote.Visibility = Visibility.Collapsed;
            foreach (var name in _attached.ToArray())
            {
                var chip = new Border
                {
                    CornerRadius = new CornerRadius(999), BorderThickness = new Thickness(1),
                    Padding = new Thickness(9, 3, 6, 3), Margin = new Thickness(0, 0, 6, 4),
                };
                chip.SetResourceReference(Border.BackgroundProperty, "Panel2Brush");
                chip.SetResourceReference(Border.BorderBrushProperty, "LineBrush");
                var sp = new StackPanel { Orientation = Orientation.Horizontal };
                sp.Children.Add(new TextBlock { Text = name, FontSize = 12, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 0, 6, 0) });
                var rm = UiKit.SmallButton("×", "danger");
                rm.Padding = new Thickness(5, 0, 5, 0);
                rm.Click += async (_, _) =>
                {
                    _attached.Remove(name);
                    if (_chatId.HasValue)
                        try { await _win.Api.DeleteAsync($"/api/chats/{_chatId.Value}/attach/{Uri.EscapeDataString(name)}"); } catch { }
                    PaintChips();
                };
                sp.Children.Add(rm);
                chip.Child = sp;
                _chipHost.Children.Add(chip);
            }
        }

        private async Task ExportChatAsync()
        {
            if (!_chatId.HasValue) return;
            try
            {
                var node = await _win.Api.GetAsync($"/api/chats/{_chatId.Value}/export");
                var dlg = new SaveFileDialog { Filter = "JSON (*.json)|*.json", FileName = "chat-export.json" };
                if (dlg.ShowDialog(_win) == true && node != null)
                {
                    await File.WriteAllTextAsync(dlg.FileName, node.ToJsonString(new System.Text.Json.JsonSerializerOptions { WriteIndented = true }));
                    _win.ShowToast("Чат экспортирован");
                }
            }
            catch (Exception ex) { _win.ShowToast(ex.Message, true); }
        }

        private async Task DeleteChatAsync()
        {
            if (!_chatId.HasValue) return;
            bool isTemp = (_chat?["ephemeral"]?.GetValue<int>() ?? 0) == 1;
            if (!isTemp && MessageBox.Show(_win, "Удалить этот чат?", "Local AI Dev", MessageBoxButton.YesNo, MessageBoxImage.Question) != MessageBoxResult.Yes)
                return;
            try
            {
                await _win.Api.DeleteAsync("/api/chats/" + _chatId.Value);
                _chatId = null;
                await _win.RefreshGlobalAsync();
                await LoadAsync(null);
            }
            catch (Exception ex) { _win.ShowToast(ex.Message, true); }
        }
    }
}
