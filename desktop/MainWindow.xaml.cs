using System;
using System.ComponentModel;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;
using System.Windows.Threading;
using LocalAIDev.Core;
using LocalAIDev.Views;
using Forms = System.Windows.Forms;
using Drawing = System.Drawing;

namespace LocalAIDev
{
    public partial class MainWindow : Window
    {
        public BackendProcess Backend { get; }
        public ApiClient Api { get; }
        public SseClient Sse { get; }
        private readonly UiPrefs _prefs;
        private readonly DispatcherTimer _statusTimer;
        private Forms.NotifyIcon? _tray;
        private bool _forceQuit;
        private bool _trayHintShown;

        public JsonObject? State { get; private set; }
        public JsonArray Chats { get; private set; } = new JsonArray();
        public JsonArray Projects { get; private set; } = new JsonArray();
        public JsonObject? ModelStatus { get; private set; }

        private string _activeRoute = "chat";
        private int? _activeChatId;
        private int? _activeProjectId;
        private int? _activeTaskId;

        private ChatView? _chatView;
        private CodeView? _codeView;
        private ModelsView? _modelsView;
        private SkillsKbView? _skillsKbView;
        private SettingsLanView? _settingsView;
        private UserControl? _currentView;

        public MainWindow(BackendProcess backend, UiPrefs prefs)
        {
            InitializeComponent();
            Backend = backend;
            _prefs = prefs;
            Api = new ApiClient(backend.BaseUrl);
            Sse = new SseClient(backend.BaseUrl);
            Sse.EventReceived += OnSseEvent;

            _statusTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(5) };
            _statusTimer.Tick += async (_, _) => await RefreshStatusOnlyAsync();

            InitTray();
            ApplySidebarWidth();

            StateChanged += (_, _) =>
            {
                bool max = WindowState == WindowState.Maximized;
                WindowOuterBorder.BorderThickness = max ? new Thickness(7) : new Thickness(1);
                MaxGlyph.Data = Geometry.Parse(max
                    ? "M 1,3 L 7,3 L 7,9 L 1,9 Z M 3,3 L 3,1 L 9,1 L 9,7 L 7,7"
                    : "M 1,1 L 9,1 L 9,9 L 1,9 Z");
            };
            PreviewKeyDown += (_, e) =>
            {
                if (e.Key == Key.Escape && ModalBackdrop.Visibility == Visibility.Visible)
                {
                    CloseModalOverlay();
                    e.Handled = true;
                }
            };

            Loaded += async (_, _) => await RunPreloadAsync();
        }

        private async Task RunPreloadAsync()
        {
            PreloadErrorActions.Visibility = Visibility.Collapsed;
            PreloadStatusTb.SetResourceReference(TextBlock.ForegroundProperty, "MutedBrush");
            PreloadOverlay.BeginAnimation(OpacityProperty, new System.Windows.Media.Animation.DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(180))
            {
                EasingFunction = new System.Windows.Media.Animation.CubicEase { EasingMode = System.Windows.Media.Animation.EasingMode.EaseOut }
            });
            AnimatePreloadProgress(22);
            PreloadStatusTb.Text = "Запуск локального ядра...";

            try
            {
                await Backend.EnsureRunningAsync();
                AnimatePreloadProgress(62);
                PreloadStatusTb.Text = "Загрузка чатов, проектов и моделей...";
                await RefreshGlobalAsync();

                AnimatePreloadProgress(90);
                PreloadStatusTb.Text = "Подготовка интерфейса...";
                Sse.Start();
                _statusTimer.Start();
                Navigate(_prefs.Mode == "code" ? "projects" : "chat");

                await Dispatcher.InvokeAsync(() => { }, DispatcherPriority.Loaded);
                AnimatePreloadProgress(100);
                await Task.Delay(140);

                var ease = new System.Windows.Media.Animation.CubicEase { EasingMode = System.Windows.Media.Animation.EasingMode.EaseOut };
                MainShell.BeginAnimation(OpacityProperty, new System.Windows.Media.Animation.DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(260)) { EasingFunction = ease });
                MainShellShift.BeginAnimation(TranslateTransform.YProperty, new System.Windows.Media.Animation.DoubleAnimation(6, 0, TimeSpan.FromMilliseconds(280)) { EasingFunction = ease });

                var fadeOut = new System.Windows.Media.Animation.DoubleAnimation(1, 0, TimeSpan.FromMilliseconds(220)) { EasingFunction = ease };
                fadeOut.Completed += (_, _) =>
                {
                    PreloadOverlay.Visibility = Visibility.Collapsed;
                    if (!_prefs.TutorialSeen)
                        TutorialOverlay.Show(this, _prefs);
                };
                PreloadOverlay.BeginAnimation(OpacityProperty, fadeOut);
            }
            catch (Exception ex)
            {
                PreloadStatusTb.Text = "Не удалось запустить локальное ядро:\n" + ex.Message;
                PreloadStatusTb.SetResourceReference(TextBlock.ForegroundProperty, "BadBrush");
                PreloadErrorActions.Visibility = Visibility.Visible;
            }
        }

        private void AnimatePreloadProgress(double target)
        {
            var anim = new System.Windows.Media.Animation.DoubleAnimation(target, TimeSpan.FromMilliseconds(220))
            {
                EasingFunction = new System.Windows.Media.Animation.CubicEase { EasingMode = System.Windows.Media.Animation.EasingMode.EaseOut }
            };
            PreloadBar.BeginAnimation(System.Windows.Controls.Primitives.RangeBase.ValueProperty, anim);
        }

        private async void PreloadRetry_Click(object sender, RoutedEventArgs e) => await RunPreloadAsync();
        private async void PreloadQuit_Click(object sender, RoutedEventArgs e) => await QuitCompletelyAsync();

        private void WinMin_Click(object sender, RoutedEventArgs e) => WindowState = WindowState.Minimized;
        private void WinMax_Click(object sender, RoutedEventArgs e) => WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized;
        private void WinClose_Click(object sender, RoutedEventArgs e) => Close();

        public void ShowModalOverlay(UIElement content)
        {
            ModalContentHost.Child = content;
            ModalBackdrop.Opacity = 0;
            ModalBackdrop.Visibility = Visibility.Visible;
            var tt = new TranslateTransform(0, 12);
            ModalCard.RenderTransform = tt;
            var ease = new System.Windows.Media.Animation.CubicEase { EasingMode = System.Windows.Media.Animation.EasingMode.EaseOut };
            ModalBackdrop.BeginAnimation(OpacityProperty, new System.Windows.Media.Animation.DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(160)));
            tt.BeginAnimation(TranslateTransform.YProperty, new System.Windows.Media.Animation.DoubleAnimation(12, 0, TimeSpan.FromMilliseconds(190)) { EasingFunction = ease });
        }

        public void CloseModalOverlay()
        {
            var fade = new System.Windows.Media.Animation.DoubleAnimation(1, 0, TimeSpan.FromMilliseconds(130));
            fade.Completed += (_, _) =>
            {
                ModalBackdrop.Visibility = Visibility.Collapsed;
                ModalContentHost.Child = null;
            };
            ModalBackdrop.BeginAnimation(OpacityProperty, fade);
        }

        private void ModalBackdrop_MouseDown(object sender, MouseButtonEventArgs e) => CloseModalOverlay();
        private void ModalCard_MouseDown(object sender, MouseButtonEventArgs e) => e.Handled = true;

        private void InitTray()
        {
            try
            {
                var streamInfo = Application.GetResourceStream(new Uri("pack://application:,,,/Assets/app.ico"));
                if (streamInfo == null) return;
                _tray = new Forms.NotifyIcon
                {
                    Icon = new Drawing.Icon(streamInfo.Stream),
                    Text = "Local AI Dev",
                    Visible = true,
                };
                var menu = new Forms.ContextMenuStrip();
                var openItem = menu.Items.Add("Открыть Local AI Dev");
                var unloadItem = menu.Items.Add("Выгрузить модель из памяти");
                menu.Items.Add(new Forms.ToolStripSeparator());
                var quitItem = menu.Items.Add("Выйти полностью");

                openItem.Click += (_, _) => Dispatcher.BeginInvoke(new Action(BringToFront));
                _tray.DoubleClick += (_, _) => Dispatcher.BeginInvoke(new Action(BringToFront));
                unloadItem.Click += async (_, _) =>
                {
                    try
                    {
                        await Api.PostAsync("/api/models/unload");
                        _tray.ShowBalloonTip(1800, "Local AI Dev", "Модель выгружена из памяти", Forms.ToolTipIcon.Info);
                        await Dispatcher.InvokeAsync(async () => await RefreshStatusOnlyAsync());
                    }
                    catch { }
                };
                quitItem.Click += (_, _) => Dispatcher.BeginInvoke(new Action(async () => await QuitCompletelyAsync()));
                _tray.ContextMenuStrip = menu;
            }
            catch { }
        }

        public void BringToFront()
        {
            if (!IsVisible) Show();
            if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
            Activate();
            Topmost = true;
            Topmost = false;
            Focus();
        }

        protected override void OnClosing(CancelEventArgs e)
        {
            if (!_forceQuit && _tray != null)
            {
                e.Cancel = true;
                Hide();
                if (!_trayHintShown)
                {
                    _trayHintShown = true;
                    _tray.ShowBalloonTip(2000, "Local AI Dev", "Приложение свёрнуто в трей. Правый клик по значку — полный выход.", Forms.ToolTipIcon.Info);
                }
                return;
            }
            base.OnClosing(e);
        }

        public async Task QuitCompletelyAsync()
        {
            _forceQuit = true;
            _statusTimer.Stop();
            Sse.Dispose();
            if (_tray != null) { _tray.Visible = false; _tray.Dispose(); _tray = null; }
            await Backend.ShutdownBackendAsync(Api);
            Api.Dispose();
            Application.Current.Shutdown(0);
        }

        public void ShowToast(string message, bool isError = false)
        {
            var tt = new TranslateTransform(24, 0);
            var card = new Border
            {
                CornerRadius = new CornerRadius(9),
                BorderThickness = new Thickness(1),
                Padding = new Thickness(14, 9, 14, 9),
                Margin = new Thickness(0, 6, 0, 0),
                MaxWidth = 420,
                Opacity = 0,
                RenderTransform = tt,
                Effect = new System.Windows.Media.Effects.DropShadowEffect { BlurRadius = 14, ShadowDepth = 3, Opacity = 0.25, Direction = 270, Color = Colors.Black },
            };
            card.SetResourceReference(Border.BackgroundProperty, "PanelGradBrush");
            card.SetResourceReference(Border.BorderBrushProperty, isError ? "BadBrush" : "LineBrush");
            var txt = new TextBlock { Text = message, TextWrapping = TextWrapping.Wrap, FontSize = 13 };
            txt.SetResourceReference(TextBlock.ForegroundProperty, isError ? "BadBrush" : "TextBrush");
            card.Child = txt;
            ToastHost.Children.Add(card);

            var ease = new System.Windows.Media.Animation.CubicEase { EasingMode = System.Windows.Media.Animation.EasingMode.EaseOut };
            card.BeginAnimation(OpacityProperty, new System.Windows.Media.Animation.DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(180)));
            tt.BeginAnimation(TranslateTransform.XProperty, new System.Windows.Media.Animation.DoubleAnimation(24, 0, TimeSpan.FromMilliseconds(200)) { EasingFunction = ease });

            var t = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(isError ? 5500 : 3200) };
            t.Tick += (_, _) =>
            {
                t.Stop();
                var fade = new System.Windows.Media.Animation.DoubleAnimation(1, 0, TimeSpan.FromMilliseconds(180));
                fade.Completed += (_, _) => ToastHost.Children.Remove(card);
                card.BeginAnimation(OpacityProperty, fade);
            };
            t.Start();
        }

        private EventHandler? _sideRenderHandler;
        private double _expandedWidth = 246;

        private void ApplySidebarWidth(bool animate = false, Action? onComplete = null)
        {
            double targetW = _prefs.Collapsed ? 60 : Math.Max(190, Math.Min(295, _expandedWidth));
            SidebarCol.MinWidth = _prefs.Collapsed ? 60 : 190;
            SideSplitter.Visibility = _prefs.Collapsed ? Visibility.Collapsed : Visibility.Visible;
            SideRoot.Margin = _prefs.Collapsed ? new Thickness(6, 10, 6, 10) : new Thickness(10, 10, 10, 10);
            if (!animate)
            {
                SideRoot.Width = double.NaN;
                SideRoot.HorizontalAlignment = HorizontalAlignment.Stretch;
                SidebarCol.Width = new GridLength(targetW);
                onComplete?.Invoke();
                return;
            }
            if (_sideRenderHandler != null)
            {
                CompositionTarget.Rendering -= _sideRenderHandler;
                _sideRenderHandler = null;
            }
            double startW = SidebarCol.Width.Value;
            // Фиксируем внутреннюю ширину на время движения, чтобы текст и кнопки не прыгали при пересчёте layout
            if (!_prefs.Collapsed)
            {
                SideRoot.HorizontalAlignment = HorizontalAlignment.Left;
                SideRoot.Width = Math.Max(170, targetW - 20);
            }
            var sw = System.Diagnostics.Stopwatch.StartNew();
            const double durMs = 220.0;
            _sideRenderHandler = (_, _) =>
            {
                double p = Math.Min(1.0, sw.Elapsed.TotalMilliseconds / durMs);
                double eased = 1.0 - Math.Pow(1.0 - p, 3);
                SidebarCol.Width = new GridLength(startW + (targetW - startW) * eased);
                if (p >= 1.0)
                {
                    CompositionTarget.Rendering -= _sideRenderHandler;
                    _sideRenderHandler = null;
                    SideRoot.Width = double.NaN;
                    SideRoot.HorizontalAlignment = HorizontalAlignment.Stretch;
                    onComplete?.Invoke();
                }
            };
            CompositionTarget.Rendering += _sideRenderHandler;
        }

        private void SideSplitter_DragCompleted(object sender, System.Windows.Controls.Primitives.DragCompletedEventArgs e)
        {
            if (!_prefs.Collapsed)
                _expandedWidth = Math.Max(190, Math.Min(295, SidebarCol.ActualWidth));
        }

        private void ToggleSidebar()
        {
            if (!_prefs.Collapsed && SidebarCol.ActualWidth >= 190)
                _expandedWidth = Math.Min(295, SidebarCol.ActualWidth);
            _prefs.Collapsed = !_prefs.Collapsed;
            ThemeManager.SavePrefs(_prefs);
            RebuildSidebar();
            AnimateSidebarCollapseTransition();
            ApplySidebarWidth(animate: true);
        }

        private void AnimateSidebarCollapseTransition()
        {
            var ease = new System.Windows.Media.Animation.CubicEase { EasingMode = System.Windows.Media.Animation.EasingMode.EaseOut };
            var tt = new TranslateTransform(0, _prefs.Collapsed ? -6 : 6);
            ModeSwitchHost.RenderTransform = tt;
            ModeSwitchHost.Opacity = 0.25;
            ModeSwitchHost.BeginAnimation(OpacityProperty, new System.Windows.Media.Animation.DoubleAnimation(0.25, 1, TimeSpan.FromMilliseconds(210)) { EasingFunction = ease });
            tt.BeginAnimation(TranslateTransform.YProperty, new System.Windows.Media.Animation.DoubleAnimation(_prefs.Collapsed ? -6 : 6, 0, TimeSpan.FromMilliseconds(220)) { EasingFunction = ease });

            SideBody.Opacity = 0.35;
            SideBody.BeginAnimation(OpacityProperty, new System.Windows.Media.Animation.DoubleAnimation(0.35, 1, TimeSpan.FromMilliseconds(210)));
            SideFooter.Opacity = 0.45;
            SideFooter.BeginAnimation(OpacityProperty, new System.Windows.Media.Animation.DoubleAnimation(0.45, 1, TimeSpan.FromMilliseconds(210)));
        }

        private void SwitchMode(string mode)
        {
            if (_prefs.Mode == mode) return;
            _prefs.Mode = mode;
            ThemeManager.SavePrefs(_prefs);
            if (mode == "chat" && !(_activeRoute == "chat" || _activeRoute == "skills" || _activeRoute == "kb"))
                Navigate("chat");
            else if (mode == "code" && !(_activeRoute == "projects" || _activeRoute == "project" || _activeRoute == "task" || _activeRoute == "queue" || _activeRoute == "memory" || _activeRoute == "perms"))
                Navigate("projects");
            else
                RebuildSidebar();
        }

        private void SetActiveView(UserControl nextView, int slideDir)
        {
            if (_currentView == nextView)
            {
                if (!ViewHost.Children.Contains(nextView))
                {
                    ViewHost.Children.Clear();
                    ViewHost.Children.Add(nextView);
                }
                return;
            }

            var prev = _currentView;
            _currentView = nextView;

            // Очищаем возможные старые уходящие слои, оставляя только текущий prev
            for (int i = ViewHost.Children.Count - 1; i >= 0; i--)
            {
                if (ViewHost.Children[i] != prev && ViewHost.Children[i] != nextView)
                    ViewHost.Children.RemoveAt(i);
            }

            if (!ViewHost.Children.Contains(nextView))
                ViewHost.Children.Add(nextView);

            var ease = new System.Windows.Media.Animation.CubicEase { EasingMode = System.Windows.Media.Animation.EasingMode.EaseOut };
            double dx = slideDir == 0 ? 0 : 18 * slideDir;
            double dy = slideDir == 0 ? 8 : 0;

            var inTt = new TranslateTransform(dx, dy);
            nextView.RenderTransform = inTt;
            nextView.Opacity = 0;
            nextView.BeginAnimation(OpacityProperty, new System.Windows.Media.Animation.DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(220)) { EasingFunction = ease });
            if (dx != 0)
                inTt.BeginAnimation(TranslateTransform.XProperty, new System.Windows.Media.Animation.DoubleAnimation(dx, 0, TimeSpan.FromMilliseconds(240)) { EasingFunction = ease });
            if (dy != 0)
                inTt.BeginAnimation(TranslateTransform.YProperty, new System.Windows.Media.Animation.DoubleAnimation(dy, 0, TimeSpan.FromMilliseconds(220)) { EasingFunction = ease });

            if (prev != null && ViewHost.Children.Contains(prev))
            {
                prev.IsHitTestVisible = false;
                var outTt = new TranslateTransform(0, 0);
                prev.RenderTransform = outTt;
                var fadeOut = new System.Windows.Media.Animation.DoubleAnimation(1, 0, TimeSpan.FromMilliseconds(180)) { EasingFunction = ease };
                fadeOut.Completed += (_, _) =>
                {
                    if (_currentView != prev)
                        ViewHost.Children.Remove(prev);
                    prev.IsHitTestVisible = true;
                    prev.Opacity = 1;
                    prev.RenderTransform = Transform.Identity;
                };
                prev.BeginAnimation(OpacityProperty, fadeOut);
                if (dx != 0)
                    outTt.BeginAnimation(TranslateTransform.XProperty, new System.Windows.Media.Animation.DoubleAnimation(0, -dx * 0.7, TimeSpan.FromMilliseconds(190)) { EasingFunction = ease });
            }
        }

        private static bool IsChatSideRoute(string r) => r == "chat" || r == "skills" || r == "kb";
        private static bool IsCodeSideRoute(string r) => r == "projects" || r == "project" || r == "task" || r == "queue" || r == "memory" || r == "perms";

        public void Navigate(string route, int? id = null)
        {
            string prevRoute = _activeRoute;
            _activeRoute = route;
            int dir = (IsChatSideRoute(prevRoute) && IsCodeSideRoute(route)) ? 1 : (IsCodeSideRoute(prevRoute) && IsChatSideRoute(route)) ? -1 : 0;

            if (route == "chat")
            {
                _prefs.Mode = "chat";
                if (id.HasValue) _activeChatId = id;
                _chatView ??= new ChatView(this);
                SetActiveView(_chatView, dir);
                _ = _chatView.LoadAsync(_activeChatId);
            }
            else if (route == "skills" || route == "kb")
            {
                _skillsKbView ??= new SkillsKbView(this);
                SetActiveView(_skillsKbView, dir);
                _ = _skillsKbView.ShowSectionAsync(route);
            }
            else if (route == "projects" || route == "project" || route == "task" || route == "queue" || route == "memory")
            {
                _prefs.Mode = "code";
                if (route == "project" && id.HasValue) _activeProjectId = id;
                if (route == "task" && id.HasValue) _activeTaskId = id;
                _codeView ??= new CodeView(this);
                SetActiveView(_codeView, dir);
                _ = _codeView.NavigateSubAsync(route, id ?? (route == "project" ? _activeProjectId : _activeTaskId));
            }
            else if (route == "models")
            {
                _modelsView ??= new ModelsView(this);
                SetActiveView(_modelsView, 0);
                _ = _modelsView.RefreshAsync();
            }
            else if (route == "settings" || route == "perms" || route == "lan")
            {
                _settingsView ??= new SettingsLanView(this);
                SetActiveView(_settingsView, 0);
                _ = _settingsView.ShowTabAsync(route == "perms" ? "perms" : route == "lan" ? "lan" : "general");
            }
            RebuildSidebar();
        }

        public void StartNewChatDraft(bool ephemeral)
        {
            int dir = IsCodeSideRoute(_activeRoute) ? -1 : 0;
            _activeChatId = null;
            _activeRoute = "chat";
            _prefs.Mode = "chat";
            _chatView ??= new ChatView(this);
            SetActiveView(_chatView, dir);
            _ = _chatView.StartDraftAsync(ephemeral);
            RebuildSidebar();
        }

        public async Task RefreshGlobalAsync()
        {
            try
            {
                var stTask = Api.GetAsync("/api/state");
                var chTask = Api.GetAsync("/api/chats");
                var prTask = Api.GetAsync("/api/projects");
                var msTask = Api.GetAsync("/api/status");
                await Task.WhenAll(stTask, chTask, prTask, msTask);

                State = stTask.Result as JsonObject;
                Chats = chTask.Result as JsonArray ?? new JsonArray();
                Projects = prTask.Result as JsonArray ?? new JsonArray();
                ModelStatus = msTask.Result as JsonObject;

                if (!_activeChatId.HasValue && Chats.Count > 0)
                {
                    var firstReg = Chats.OfType<JsonObject>().FirstOrDefault(c => (c["ephemeral"]?.GetValue<int>() ?? 0) == 0);
                    _activeChatId = firstReg?["id"]?.GetValue<int>();
                }
                RebuildApprovals();
                RebuildSidebar();
            }
            catch { }
        }

        private async Task RefreshStatusOnlyAsync()
        {
            try
            {
                var stTask = Api.GetAsync("/api/state");
                var msTask = Api.GetAsync("/api/status");
                await Task.WhenAll(stTask, msTask);
                State = stTask.Result as JsonObject;
                ModelStatus = msTask.Result as JsonObject;
                RebuildApprovals();
                RebuildSidebarFooter();
            }
            catch { }
        }

        private void OnSseEvent(JsonObject ev)
        {
            Dispatcher.BeginInvoke(new Action(async () =>
            {
                var type = ev["type"]?.GetValue<string>() ?? "";
                if (type == "chat")
                {
                    if (_chatView != null && _currentView == _chatView)
                        await _chatView.OnChatSseAsync(ev);
                    if (ev["done"]?.GetValue<bool>() == true)
                        await RefreshGlobalAsync();
                    return;
                }
                if (type == "relay")
                {
                    if (_chatView != null && _currentView == _chatView)
                        _chatView.OnRelayStage(ev);
                    return;
                }
                if (type == "delta" || type == "task_event")
                {
                    if (_codeView != null && _currentView == _codeView)
                        await _codeView.OnTaskSseAsync(ev);
                    return;
                }
                if (type == "pull")
                {
                    if (_modelsView != null && _currentView == _modelsView)
                        _modelsView.OnPullProgress(ev);
                    return;
                }
                await RefreshGlobalAsync();
                if (_chatView != null && _currentView == _chatView && ev["what"]?.GetValue<string>() == "chats")
                    await _chatView.ReloadCurrentIfMatchesAsync();
                if (_codeView != null && _currentView == _codeView)
                    await _codeView.OnBackendChangedAsync(ev["what"]?.GetValue<string>() ?? "");
            }));
        }

        private void RebuildApprovals()
        {
            ApprovalsBar.Children.Clear();
            var arr = State?["approvals"] as JsonArray;
            if (arr == null || arr.Count == 0) return;

            foreach (var item in arr.OfType<JsonObject>())
            {
                int id = item["id"]?.GetValue<int>() ?? 0;
                string kind = item["kind"]?.GetValue<string>() ?? "permission";
                string taskTitle = item["task_title"]?.GetValue<string>() ?? "";
                string detail = item["detail"]?.GetValue<string>() ?? "";

                var bar = new Border
                {
                    BorderThickness = new Thickness(0, 0, 0, 1),
                    Padding = new Thickness(20, 10, 20, 10),
                };
                bar.SetResourceReference(Border.BackgroundProperty, "Panel2Brush");
                bar.SetResourceReference(Border.BorderBrushProperty, "AccentBrush");

                var sp = new StackPanel();
                sp.Children.Add(UiKit.Muted($"Задача «{taskTitle}» {(kind == "question" ? "задаёт вопрос" : "запрашивает разрешение")}:"));
                var pre = UiKit.SelectableText(detail, mono: true);
                pre.SetResourceReference(TextBox.ForegroundProperty, "AccentBrush");
                pre.Margin = new Thickness(0, 3, 0, 8);
                sp.Children.Add(pre);

                var row = new WrapPanel();
                TextBox? ansBox = null;
                if (kind == "question")
                {
                    ansBox = UiKit.InputBox();
                    ansBox.Width = 340;
                    ansBox.Margin = new Thickness(0, 0, 8, 0);
                    row.Children.Add(ansBox);
                }
                var yesBtn = UiKit.SmallButton(kind == "question" ? "Ответить" : "Разрешить", "primary");
                yesBtn.Margin = new Thickness(0, 0, 8, 0);
                var noBtn = UiKit.SmallButton(kind == "question" ? "Пропустить" : "Отклонить", "danger");

                yesBtn.Click += async (_, _) =>
                {
                    try { await Api.PostAsync("/api/approvals/" + id, new { decision = "yes", answer = ansBox?.Text ?? "" }); await RefreshGlobalAsync(); }
                    catch (Exception ex) { ShowToast(ex.Message, true); }
                };
                noBtn.Click += async (_, _) =>
                {
                    try { await Api.PostAsync("/api/approvals/" + id, new { decision = "no", answer = "" }); await RefreshGlobalAsync(); }
                    catch (Exception ex) { ShowToast(ex.Message, true); }
                };
                row.Children.Add(yesBtn);
                row.Children.Add(noBtn);
                sp.Children.Add(row);
                bar.Child = sp;
                ApprovalsBar.Children.Add(bar);
            }
        }

        private Button MakeSidebarItem(string iconData, string label, bool active, Action onClick, string? badge = null, Action? onDelete = null)
        {
            var btn = new Button
            {
                Cursor = Cursors.Hand,
                Margin = new Thickness(0, 1, 0, 1),
                ToolTip = _prefs.Collapsed ? label : null,
                HorizontalContentAlignment = _prefs.Collapsed ? HorizontalAlignment.Center : HorizontalAlignment.Stretch,
            };
            btn.SetResourceReference(FrameworkElement.StyleProperty, "GhostBtnStyle");
            if (_prefs.Collapsed)
            {
                btn.Width = 42;
                btn.Height = 38;
                btn.Padding = new Thickness(0);
                btn.HorizontalAlignment = HorizontalAlignment.Center;
                btn.Content = UiKit.Icon(iconData, 18, active ? "AccentBrush" : "MutedBrush");
            }
            else
            {
                btn.Padding = new Thickness(10, 6, 8, 6);
                var dp = new DockPanel();
                if (onDelete != null)
                {
                    var delB = new Button
                    {
                        Content = "×",
                        Width = 22,
                        Height = 22,
                        Padding = new Thickness(0),
                        FontSize = 14,
                        Margin = new Thickness(4, 0, 0, 0),
                        ToolTip = "Удалить чат",
                        Cursor = Cursors.Hand,
                        VerticalAlignment = VerticalAlignment.Center,
                    };
                    delB.SetResourceReference(FrameworkElement.StyleProperty, "GhostBtnStyle");
                    delB.SetResourceReference(Control.ForegroundProperty, "MutedBrush");
                    delB.Click += (_, e) => { e.Handled = true; onDelete(); };
                    DockPanel.SetDock(delB, Dock.Right);
                    dp.Children.Add(delB);
                }
                if (!string.IsNullOrEmpty(badge))
                {
                    var b = UiKit.Badge(badge, "AccentBrush");
                    DockPanel.SetDock(b, Dock.Right);
                    dp.Children.Add(b);
                }
                var ic = UiKit.Icon(iconData, 16, active ? "AccentBrush" : "MutedBrush");
                ic.Margin = new Thickness(0, 0, 9, 0);
                DockPanel.SetDock(ic, Dock.Left);
                dp.Children.Add(ic);
                var tb = new TextBlock
                {
                    Text = label,
                    TextTrimming = TextTrimming.CharacterEllipsis,
                    VerticalAlignment = VerticalAlignment.Center,
                    FontWeight = active ? FontWeights.SemiBold : FontWeights.Normal,
                };
                tb.SetResourceReference(TextBlock.ForegroundProperty, active ? "TextBrush" : "MutedBrush");
                dp.Children.Add(tb);
                btn.Content = dp;
            }
            if (active) btn.SetResourceReference(Control.BackgroundProperty, "Panel2Brush");
            btn.Click += (_, _) => onClick();
            return btn;
        }

        private string _prevSwitchMode = "";
        private void RebuildSidebar()
        {
            // 1. Шапка
            SideHeader.Children.Clear();
            var collapseBtn = new Button
            {
                Width = 36, Height = 34, Padding = new Thickness(0), Cursor = Cursors.Hand,
                ToolTip = _prefs.Collapsed ? "Развернуть боковую панель" : "Свернуть боковую панель",
                Content = UiKit.Icon(Icons.Collapse, 17, "MutedBrush"),
            };
            collapseBtn.SetResourceReference(FrameworkElement.StyleProperty, "GhostBtnStyle");
            System.Windows.Shell.WindowChrome.SetIsHitTestVisibleInChrome(collapseBtn, true);
            collapseBtn.Click += (_, _) => ToggleSidebar();

            if (_prefs.Collapsed)
            {
                collapseBtn.HorizontalAlignment = HorizontalAlignment.Center;
                SideHeader.Children.Add(collapseBtn);
            }
            else
            {
                var dp = new DockPanel();
                DockPanel.SetDock(collapseBtn, Dock.Right);
                dp.Children.Add(collapseBtn);

                var brand = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(4, 0, 0, 0) };
                var logoTile = new Border
                {
                    Width = 26, Height = 26, CornerRadius = new CornerRadius(7), BorderThickness = new Thickness(1),
                    Margin = new Thickness(0, 0, 8, 0),
                    Child = UiKit.Icon(Icons.Brand, 16, "AccentBrush", 2.3),
                };
                logoTile.SetResourceReference(Border.BackgroundProperty, "Panel2Brush");
                logoTile.SetResourceReference(Border.BorderBrushProperty, "LineBrush");
                brand.Children.Add(logoTile);
                brand.Children.Add(new TextBlock { Text = "Local AI Dev", FontWeight = FontWeights.SemiBold, FontSize = 14.5, VerticalAlignment = VerticalAlignment.Center });
                dp.Children.Add(brand);
                SideHeader.Children.Add(dp);
            }

            // 2. Плавный скользящий переключатель Чат / Код (sliding thumb)
            bool isCode = _prefs.Mode == "code";
            bool modeChanged = !string.IsNullOrEmpty(_prevSwitchMode) && _prevSwitchMode != _prefs.Mode;
            _prevSwitchMode = _prefs.Mode;
            var ease = new System.Windows.Media.Animation.CubicEase { EasingMode = System.Windows.Media.Animation.EasingMode.EaseOut };

            if (_prefs.Collapsed)
            {
                ModeSwitchHost.Width = 44;
                ModeSwitchHost.HorizontalAlignment = HorizontalAlignment.Center;
                var grid = new Grid();
                grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(34) });
                grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(34) });

                var thumbTt = new TranslateTransform(0, modeChanged ? (isCode ? 0 : 34) : (isCode ? 34 : 0));
                var thumb = new Border { Height = 34, CornerRadius = new CornerRadius(8), BorderThickness = new Thickness(1), RenderTransform = thumbTt };
                thumb.SetResourceReference(Border.BackgroundProperty, "BgBrush");
                thumb.SetResourceReference(Border.BorderBrushProperty, "LineBrush");
                Grid.SetRow(thumb, 0);
                grid.Children.Add(thumb);
                if (modeChanged)
                    thumbTt.BeginAnimation(TranslateTransform.YProperty, new System.Windows.Media.Animation.DoubleAnimation(isCode ? 34 : 0, TimeSpan.FromMilliseconds(210)) { EasingFunction = ease });

                var bChat = MakeModeBtn("chat", Icons.Chat, "Чат", collapsed: true);
                var bCode = MakeModeBtn("code", Icons.Code, "Код", collapsed: true);
                Grid.SetRow(bChat, 0); Grid.SetRow(bCode, 1);
                grid.Children.Add(bChat); grid.Children.Add(bCode);
                ModeSwitchHost.Child = grid;
            }
            else
            {
                ModeSwitchHost.Width = double.NaN;
                ModeSwitchHost.HorizontalAlignment = HorizontalAlignment.Stretch;
                var g = new Grid();
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

                var thumbTt = new TranslateTransform(0, 0);
                var thumb = new Border { CornerRadius = new CornerRadius(8), BorderThickness = new Thickness(1), RenderTransform = thumbTt };
                thumb.SetResourceReference(Border.BackgroundProperty, "BgBrush");
                thumb.SetResourceReference(Border.BorderBrushProperty, "LineBrush");
                Grid.SetColumn(thumb, 0);
                g.Children.Add(thumb);

                var bChat = MakeModeBtn("chat", Icons.Chat, "Чат", collapsed: false);
                var bCode = MakeModeBtn("code", Icons.Code, "Код", collapsed: false);
                Grid.SetColumn(bChat, 0); Grid.SetColumn(bCode, 1);
                g.Children.Add(bChat); g.Children.Add(bCode);
                ModeSwitchHost.Child = g;

                g.SizeChanged += (_, _) =>
                {
                    double half = g.ActualWidth / 2.0;
                    if (half <= 0) return;
                    double targetX = isCode ? half : 0;
                    if (modeChanged)
                    {
                        thumbTt.X = isCode ? 0 : half;
                        thumbTt.BeginAnimation(TranslateTransform.XProperty, new System.Windows.Media.Animation.DoubleAnimation(targetX, TimeSpan.FromMilliseconds(210)) { EasingFunction = ease });
                        modeChanged = false;
                    }
                    else thumbTt.X = targetX;
                };
            }

            // 3. Основной список в зависимости от режима
            SideBody.Children.Clear();
            if (_prefs.Mode == "chat")
            {
                SideBody.Children.Add(MakeSidebarItem(Icons.Plus, "Новый чат", false, () => StartNewChatDraft(false)));

                if (!_prefs.Collapsed)
                {
                    var hdr = UiKit.Muted("ДИАЛОГИ", 11);
                    hdr.Margin = new Thickness(10, 10, 0, 4);
                    SideBody.Children.Add(hdr);

                    var visibleChats = Chats.OfType<JsonObject>().Where(c => (c["ephemeral"]?.GetValue<int>() ?? 0) == 0).Take(25).ToList();
                    if (visibleChats.Count == 0)
                    {
                        var emp = UiKit.Muted("Чатов пока нет", 12);
                        emp.Margin = new Thickness(10, 4, 0, 8);
                        SideBody.Children.Add(emp);
                    }
                    else
                    {
                        foreach (var c in visibleChats)
                        {
                            int cid = c["id"]?.GetValue<int>() ?? 0;
                            string title = c["title"]?.GetValue<string>() ?? "Чат";
                            bool on = _activeRoute == "chat" && _activeChatId == cid;
                            SideBody.Children.Add(MakeSidebarItem(Icons.Chat, title, on, () =>
                            {
                                _activeChatId = cid;
                                Navigate("chat", cid);
                            }, null, onDelete: async () =>
                            {
                                try
                                {
                                    await Api.DeleteAsync("/api/chats/" + cid);
                                    if (_activeChatId == cid) _activeChatId = null;
                                    await RefreshGlobalAsync();
                                    if (_activeRoute == "chat" && _chatView != null) await _chatView.LoadAsync(_activeChatId);
                                }
                                catch (Exception ex) { ShowToast(ex.Message, true); }
                            }));
                        }
                    }
                }
            }
            else
            {
                int waiting = State?["approvals"] is JsonArray ap ? ap.Count : 0;
                SideBody.Children.Add(MakeSidebarItem(Icons.Folder, "Проекты", _activeRoute == "projects", () => Navigate("projects")));
                SideBody.Children.Add(MakeSidebarItem(Icons.Queue, "Очередь и ресурсы", _activeRoute == "queue", () => Navigate("queue"), waiting > 0 ? waiting.ToString() : null));
                SideBody.Children.Add(MakeSidebarItem(Icons.Memory, "Память проектов", _activeRoute == "memory", () => Navigate("memory")));
                SideBody.Children.Add(MakeSidebarItem(Icons.Shield, "Права агента", _activeRoute == "perms", () => Navigate("perms")));
                SideBody.Children.Add(MakeSidebarItem(Icons.Spark, "Навыки для кода", _activeRoute == "skills", () => Navigate("skills")));
                SideBody.Children.Add(MakeSidebarItem(Icons.Book, "Базы знаний", _activeRoute == "kb", () => Navigate("kb")));

                if (!_prefs.Collapsed && Projects.Count > 0)
                {
                    var ph = UiKit.Muted("ВАШИ ПРОЕКТЫ", 11);
                    ph.Margin = new Thickness(10, 12, 0, 4);
                    SideBody.Children.Add(ph);
                    foreach (var p in Projects.OfType<JsonObject>().Take(15))
                    {
                        int pid = p["id"]?.GetValue<int>() ?? 0;
                        string pname = p["name"]?.GetValue<string>() ?? "Проект";
                        int done = p["done"]?.GetValue<int>() ?? 0;
                        int total = p["tasks"]?.GetValue<int>() ?? 0;
                        bool on = _activeRoute == "project" && _activeProjectId == pid;
                        SideBody.Children.Add(MakeSidebarItem(Icons.Code, pname, on, () => Navigate("project", pid), total > 0 ? $"{done}/{total}" : null));
                    }
                }
            }

            // 4. Нижний блок
            RebuildSidebarFooter();
        }

        private Button MakeModeBtn(string mode, string iconData, string title, bool collapsed)
        {
            bool on = _prefs.Mode == mode;
            var b = new Button
            {
                Cursor = Cursors.Hand,
                Background = Brushes.Transparent,
                BorderBrush = Brushes.Transparent,
                Padding = collapsed ? new Thickness(0, 7, 0, 7) : new Thickness(8, 6, 8, 6),
                ToolTip = collapsed ? $"Режим: {title}" : null,
            };
            b.SetResourceReference(FrameworkElement.StyleProperty, "GhostBtnStyle");

            if (collapsed)
            {
                b.Width = 38;
                b.Height = 34;
                b.Content = UiKit.Icon(iconData, 17, on ? "AccentBrush" : "MutedBrush");
            }
            else
            {
                var sp = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Center };
                var ic = UiKit.Icon(iconData, 15, on ? "AccentBrush" : "MutedBrush");
                ic.Margin = new Thickness(0, 0, 6, 0);
                sp.Children.Add(ic);
                var tb = new TextBlock { Text = title, FontSize = 13, FontWeight = on ? FontWeights.SemiBold : FontWeights.Normal };
                tb.SetResourceReference(TextBlock.ForegroundProperty, on ? "TextBrush" : "MutedBrush");
                sp.Children.Add(tb);
                b.Content = sp;
            }
            b.Click += (_, _) => SwitchMode(mode);
            return b;
        }

        public void UpdateModelStatusIndicator() => RebuildSidebarFooter();

        private void RebuildSidebarFooter()
        {
            SideFooter.Children.Clear();

            SideFooter.Children.Add(MakeSidebarItem(Icons.Cpu, "Модели и параметры", _activeRoute == "models", () => Navigate("models")));

            // Кнопка Темы — всегда доступна (и в свёрнутом виде 60px!) + явный пункт сброса темы
            var curPalette = ThemeManager.Themes.FirstOrDefault(t => t.Key == ThemeManager.CurrentKey) ?? ThemeManager.Themes[0];
            Button? themeBtn = null;
            themeBtn = MakeSidebarItem(Icons.Palette, $"Тема: {curPalette.Title}", false, () => OpenThemeMenu(themeBtn!));
            SideFooter.Children.Add(themeBtn);

            SideFooter.Children.Add(MakeSidebarItem(Icons.Settings, "Настройки и LAN", _activeRoute == "settings" || _activeRoute == "lan", () => Navigate("settings")));
            SideFooter.Children.Add(MakeSidebarItem(Icons.Help, "Обучение", false, () => TutorialOverlay.Show(this, _prefs)));

            // Живой статус модели и предупреждение о двух моделях в VRAM
            bool up = ModelStatus?["up"]?.GetValue<bool>() ?? false;
            bool has = ModelStatus?["has"]?.GetValue<bool>() ?? false;
            string activeModel = ModelStatus?["active"]?.GetValue<string>() ?? State?["settings"]?["model"]?.GetValue<string>() ?? "—";
            var loaded = (ModelStatus?["loaded"] as JsonArray)?.Select(x => x?.GetValue<string>() ?? "").Where(s => s.Length > 0).ToList() ?? new System.Collections.Generic.List<string>();
            bool busyTask = State?["running"] != null;
            bool isWorking = busyTask || (_chatView != null && _chatView.IsBusy);

            if (!_prefs.Collapsed && up && loaded.Count > 1)
            {
                var warnBox = new Border
                {
                    CornerRadius = new CornerRadius(8), BorderThickness = new Thickness(1),
                    Padding = new Thickness(8, 6, 8, 6), Margin = new Thickness(2, 6, 2, 2),
                };
                warnBox.SetResourceReference(Border.BackgroundProperty, "Panel2Brush");
                warnBox.SetResourceReference(Border.BorderBrushProperty, "WarnBrush");
                var wsp = new StackPanel();
                wsp.Children.Add(new TextBlock { Text = $"В памяти {loaded.Count} модели: {string.Join(", ", loaded)}", FontSize = 11.5, TextWrapping = TextWrapping.Wrap });
                var unlBtn = UiKit.SmallButton("Выгрузить лишнюю");
                unlBtn.Margin = new Thickness(0, 5, 0, 0);
                unlBtn.Click += async (_, _) =>
                {
                    try { await Api.PostAsync("/api/models/unload-others"); ShowToast("Лишние модели выгружены"); await RefreshStatusOnlyAsync(); }
                    catch (Exception ex) { ShowToast(ex.Message, true); }
                };
                wsp.Children.Add(unlBtn);
                warnBox.Child = wsp;
                SideFooter.Children.Add(warnBox);
                return;
            }

            // Красный = Ollama выкл, Зелёный с пульсацией/дыханием = работает, Жёлтый = в простое / выгружена
            string dotBrush = !up ? "BadBrush" : !has ? "WarnBrush" : isWorking ? "OkBrush" : "WarnBrush";
            string statusTxt = !up ? "Ollama выключена (нажмите)" : !has ? $"Не скачана: {activeModel}" : isWorking ? $"Работает: {activeModel}" : loaded.Contains(activeModel) ? $"В простое: {activeModel}" : $"Выключена (не в памяти): {activeModel}";

            var statBtn = new Button
            {
                Cursor = Cursors.Hand,
                Margin = new Thickness(0, 4, 0, 0),
                ToolTip = statusTxt,
                Padding = _prefs.Collapsed ? new Thickness(0) : new Thickness(10, 6, 10, 6),
            };
            statBtn.SetResourceReference(FrameworkElement.StyleProperty, "GhostBtnStyle");

            var dotHost = new Grid { Width = 16, Height = 16, VerticalAlignment = VerticalAlignment.Center, HorizontalAlignment = HorizontalAlignment.Center };
            var dot = new Ellipse { Width = 9, Height = 9, VerticalAlignment = VerticalAlignment.Center, HorizontalAlignment = HorizontalAlignment.Center };
            dot.SetResourceReference(Shape.FillProperty, dotBrush);
            dotHost.Children.Add(dot);

            if (isWorking && up)
            {
                var ringScale = new ScaleTransform(1, 1);
                var pulseRing = new Ellipse
                {
                    Width = 9, Height = 9,
                    RenderTransformOrigin = new Point(0.5, 0.5),
                    RenderTransform = ringScale,
                    Opacity = 0.7,
                    VerticalAlignment = VerticalAlignment.Center,
                    HorizontalAlignment = HorizontalAlignment.Center,
                };
                pulseRing.SetResourceReference(Shape.FillProperty, "OkBrush");
                dotHost.Children.Insert(0, pulseRing);

                var dur = TimeSpan.FromMilliseconds(1400);
                var ease = new System.Windows.Media.Animation.CubicEase { EasingMode = System.Windows.Media.Animation.EasingMode.EaseOut };
                ringScale.BeginAnimation(ScaleTransform.ScaleXProperty, new System.Windows.Media.Animation.DoubleAnimation(1.0, 2.2, dur) { RepeatBehavior = System.Windows.Media.Animation.RepeatBehavior.Forever, EasingFunction = ease });
                ringScale.BeginAnimation(ScaleTransform.ScaleYProperty, new System.Windows.Media.Animation.DoubleAnimation(1.0, 2.2, dur) { RepeatBehavior = System.Windows.Media.Animation.RepeatBehavior.Forever, EasingFunction = ease });
                pulseRing.BeginAnimation(OpacityProperty, new System.Windows.Media.Animation.DoubleAnimation(0.7, 0.0, dur) { RepeatBehavior = System.Windows.Media.Animation.RepeatBehavior.Forever });
                dot.BeginAnimation(OpacityProperty, new System.Windows.Media.Animation.DoubleAnimation(1.0, 0.58, TimeSpan.FromMilliseconds(700)) { AutoReverse = true, RepeatBehavior = System.Windows.Media.Animation.RepeatBehavior.Forever });
            }

            if (_prefs.Collapsed)
            {
                statBtn.Width = 42; statBtn.Height = 32; statBtn.HorizontalAlignment = HorizontalAlignment.Center;
                statBtn.Content = dotHost;
            }
            else
            {
                var dp = new DockPanel();
                dotHost.Margin = new Thickness(0, 0, 7, 0);
                DockPanel.SetDock(dotHost, Dock.Left);
                dp.Children.Add(dotHost);
                var stLbl = UiKit.Muted(statusTxt, 12);
                stLbl.TextTrimming = TextTrimming.CharacterEllipsis;
                stLbl.TextWrapping = TextWrapping.NoWrap;
                stLbl.VerticalAlignment = VerticalAlignment.Center;
                dp.Children.Add(stLbl);
                statBtn.Content = dp;
            }
            statBtn.Click += async (_, _) =>
            {
                if (!up)
                {
                    ShowToast("Запускаю Ollama…");
                    try
                    {
                        var r = await Api.PostAsync("/api/ollama/start");
                        bool started = r?["up"]?.GetValue<bool>() ?? false;
                        ShowToast(started ? "Ollama запущена" : "Не удалось запустить Ollama автоматически", !started);
                        await RefreshGlobalAsync();
                    }
                    catch (Exception ex) { ShowToast(ex.Message, true); }
                }
                else Navigate("models");
            };
            SideFooter.Children.Add(statBtn);
        }

        private void OpenThemeMenu(FrameworkElement anchor)
        {
            var cm = new ContextMenu();
            foreach (var t in ThemeManager.Themes)
            {
                var mi = new MenuItem
                {
                    Header = t.Title,
                    IsCheckable = true,
                    IsChecked = t.Key == ThemeManager.CurrentKey,
                };
                var key = t.Key;
                mi.Click += (_, _) => SetUserTheme(key);
                cm.Items.Add(mi);
            }
            cm.Items.Add(new Separator());
            var reset = new MenuItem { Header = "Сбросить тему к стандартной (Графит)" };
            reset.Click += (_, _) => SetUserTheme("dark");
            cm.Items.Add(reset);

            cm.PlacementTarget = anchor;
            cm.IsOpen = true;
        }

        public void SetUserTheme(string key)
        {
            ThemeManager.Apply(key);
            _prefs.Theme = ThemeManager.CurrentKey;
            ThemeManager.SavePrefs(_prefs);
            RebuildSidebar();
        }
    }
}
