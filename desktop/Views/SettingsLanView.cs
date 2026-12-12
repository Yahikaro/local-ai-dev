using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using LocalAIDev.Core;
using Microsoft.Win32;

namespace LocalAIDev.Views
{
    public sealed class SettingsLanView : UserControl
    {
        private readonly MainWindow _win;
        private readonly Border _host = new Border();
        private string _tab = "general";

        public SettingsLanView(MainWindow win)
        {
            _win = win;
            Content = new ScrollViewer
            {
                VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
                Padding = new Thickness(26, 20, 26, 28),
                Content = _host,
            };
        }

        public async Task ShowTabAsync(string tab)
        {
            _tab = tab;
            await _win.RefreshGlobalAsync();
            var sp = new StackPanel { MaxWidth = 1040 };
            sp.Children.Add(UiKit.Title("Настройки, права агента и мобильный LAN-порт"));
            sp.Children.Add(UiKit.Muted("Все данные хранятся локально на вашем компьютере."));

            var nav = new WrapPanel { Margin = new Thickness(0, 10, 0, 14) };
            foreach (var (k, lbl) in new[] { ("general", "Общие, темы и данные"), ("perms", "Расширенные права агента"), ("lan", "Мобильный LAN-порт и QR-код") })
            {
                var b = UiKit.SmallButton(lbl, _tab == k ? "primary" : "default");
                b.Margin = new Thickness(0, 0, 8, 6);
                string copy = k;
                b.Click += async (_, _) => await ShowTabAsync(copy);
                nav.Children.Add(b);
            }
            sp.Children.Add(nav);

            try
            {
                if (_tab == "perms") BuildPermissionsSection(sp);
                else if (_tab == "lan") await BuildLanSectionAsync(sp);
                else await BuildGeneralSectionAsync(sp);
            }
            catch (Exception ex) { _win.ShowToast(ex.Message, true); }

            _host.Child = sp;
        }

        // ---------------- 1. РАСШИРЕННЫЕ ПРАВА АГЕНТА ----------------
        private void BuildPermissionsSection(StackPanel sp)
        {
            var s = _win.State?["settings"] as JsonObject;
            if (s == null) return;

            var cardSp = new StackPanel();
            cardSp.Children.Add(UiKit.SectionTitle("Гранулярные права автономного агента (режим «Код»)"));
            cardSp.Children.Add(UiKit.Muted("Доступ к секретным файлам (.env, ключи, пароли) всегда запрашивает подтверждение независимо от настроек, а прямая запись в папку .git запрещена всегда."));

            var cats = new (string Key, string Title, string Desc)[]
            {
                ("perm_fs_write", "Создание и запись файлов внутри папки проекта", "Базовая работа агента с кодом проекта (рекомендуется: Разрешено)."),
                ("perm_fs_delete", "Удаление файлов внутри папки проекта", "Инструмент delete_file и команды удаления rm / del / Remove-Item."),
                ("perm_fs_outside", "Доступ к файлам за пределами папки проекта", "Чтение и запись в любых других папках диска (рекомендуется: Запрещено)."),
                ("perm_run", "Запуск обычных локальных команд PowerShell", "Сборка, тесты и скрипты внутри папки проекта, не входящие в белый список."),
                ("perm_git", "Опасные операции Git (push, reset --hard, clean)", "Команды, способные перезаписать историю или отправить код во внешний репозиторий."),
                ("perm_network", "Сетевые запросы и установка пакетов (npm, pip, winget, curl)", "Защита от скачивания непроверенных или выдуманных моделью пакетов (slopsquatting)."),
            };

            var combos = new Dictionary<string, ComboBox>();
            foreach (var (key, title, desc) in cats)
            {
                string cur = s[key]?.GetValue<string>() ?? "ask";
                cardSp.Children.Add(UiKit.Label(title));
                var cb = UiKit.Combo();
                cb.Items.Add(new ComboBoxItem { Content = "Разрешено автоматически", Tag = "allow", IsSelected = cur == "allow" });
                cb.Items.Add(new ComboBoxItem { Content = "Всегда спрашивать подтверждение", Tag = "ask", IsSelected = cur == "ask" });
                cb.Items.Add(new ComboBoxItem { Content = "Строго запрещено", Tag = "deny", IsSelected = cur == "deny" });
                cardSp.Children.Add(cb);
                cardSp.Children.Add(UiKit.Muted(desc, 11.5));
                combos[key] = cb;
            }

            var saveBtn = UiKit.ActionButton("Сохранить права агента", "primary");
            saveBtn.HorizontalAlignment = HorizontalAlignment.Left;
            saveBtn.Margin = new Thickness(0, 12, 0, 0);
            saveBtn.Click += async (_, _) =>
            {
                var body = new JsonObject();
                foreach (var kv in combos)
                    body[kv.Key] = (kv.Value.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? "ask";
                await _win.Api.PutAsync("/api/settings", body);
                await _win.RefreshGlobalAsync();
                _win.ShowToast("Права агента обновлены");
            };
            cardSp.Children.Add(saveBtn);
            sp.Children.Add(UiKit.Card(cardSp));
        }

        // ---------------- 2. МОБИЛЬНЫЙ LAN-ПОРТ И ВЕКТОРНЫЙ QR ----------------
        private async Task BuildLanSectionAsync(StackPanel sp)
        {
            var info = await _win.Api.GetAsync("/api/lan/info") as JsonObject;
            if (info == null) return;

            bool enabled = info["enabled"]?.GetValue<bool>() ?? false;
            string pin = info["pin"]?.GetValue<string>() ?? "";
            int sessions = info["sessions"]?.GetValue<int>() ?? 0;
            var urls = (info["urls"] as JsonArray ?? new JsonArray()).OfType<JsonObject>().ToList();

            var topSp = new StackPanel();
            topSp.Children.Add(UiKit.SectionTitle("Мобильный доступ в домашней сети (Wi-Fi / LAN без туннелей)"));
            topSp.Children.Add(UiKit.Muted("Телефон и компьютер работают с единой базой чатов и проектов в реальном времени. Внешние адреса из интернета блокируются автоматически, вход из локальной сети защищён 6-значным PIN-кодом."));

            var toggleCb = new CheckBox
            {
                Content = "Включить доступ с телефона в локальной сети",
                IsChecked = enabled,
                FontWeight = FontWeights.SemiBold,
                Margin = new Thickness(0, 10, 0, 10),
            };
            toggleCb.Click += async (_, _) =>
            {
                string next = toggleCb.IsChecked == true ? "1" : "0";
                await _win.Api.PutAsync("/api/settings", new { lan_enabled = next });
                _win.ShowToast(next == "1" ? "Мобильный LAN-порт включён" : "Мобильный LAN-порт выключен (сервер слушает только 127.0.0.1)");
                await ShowTabAsync("lan");
            };
            topSp.Children.Add(toggleCb);

            var grid = new Grid();
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1.2, GridUnitType.Star) });
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(18) });
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(240) });

            var left = new StackPanel();
            left.Children.Add(UiKit.Label("6-значный PIN-код для входа с телефона"));
            var pinRow = new WrapPanel { VerticalAlignment = VerticalAlignment.Center };
            var pinBox = UiKit.InputBox(pin, mono: true);
            pinBox.Width = 130; pinBox.FontSize = 18; pinBox.FontWeight = FontWeights.Bold; pinBox.MaxLength = 6;
            pinBox.Margin = new Thickness(0, 0, 8, 0);

            var savePinBtn = UiKit.SmallButton("Задать свой PIN");
            savePinBtn.Margin = new Thickness(0, 0, 8, 0);
            savePinBtn.Click += async (_, _) =>
            {
                string p = pinBox.Text.Trim();
                if (p.Length != 6 || !p.All(char.IsDigit)) { _win.ShowToast("PIN должен состоять ровно из 6 цифр", true); return; }
                await _win.Api.PutAsync("/api/settings", new { lan_pin = p });
                _win.ShowToast("PIN-код обновлён, старые сессии сброшены");
                await ShowTabAsync("lan");
            };
            var regenBtn = UiKit.SmallButton("Сгенерировать новый");
            regenBtn.Click += async (_, _) =>
            {
                await _win.Api.PostAsync("/api/lan/reset-pin");
                _win.ShowToast("Создан новый PIN-код");
                await ShowTabAsync("lan");
            };
            pinRow.Children.Add(pinBox); pinRow.Children.Add(savePinBtn); pinRow.Children.Add(regenBtn);
            left.Children.Add(pinRow);

            left.Children.Add(UiKit.Label("Адрес для открытия в браузере телефона"));
            var qrImg = new Image { Width = 196, Height = 196, Stretch = Stretch.Uniform };
            RenderOptions.SetBitmapScalingMode(qrImg, BitmapScalingMode.NearestNeighbor);

            if (urls.Count == 0)
            {
                left.Children.Add(UiKit.Muted("Активное подключение Wi-Fi / Ethernet с локальным IPv4 не найдено."));
            }
            else
            {
                var urlCombo = UiKit.Combo();
                foreach (var u in urls)
                {
                    string uStr = u["url"]?.GetValue<string>() ?? "";
                    string adapter = u["name"]?.GetValue<string>() ?? "";
                    urlCombo.Items.Add(new ComboBoxItem { Content = $"{uStr}  ({adapter})", Tag = uStr });
                }
                urlCombo.SelectedIndex = 0;

                void UpdateQr()
                {
                    string u = (urlCombo.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? "";
                    if (!string.IsNullOrEmpty(u)) qrImg.Source = QrCode.RenderImage(u, scale: 6);
                }
                urlCombo.SelectionChanged += (_, _) => UpdateQr();
                UpdateQr();

                left.Children.Add(urlCombo);
                var copyBtn = UiKit.SmallButton("Копировать ссылку");
                copyBtn.HorizontalAlignment = HorizontalAlignment.Left;
                copyBtn.Margin = new Thickness(0, 6, 0, 10);
                copyBtn.Click += (_, _) =>
                {
                    string u = (urlCombo.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? "";
                    if (!string.IsNullOrEmpty(u)) { Clipboard.SetText(u); _win.ShowToast("Ссылка скопирована: " + u); }
                };
                left.Children.Add(copyBtn);
            }

            var sessRow = new WrapPanel { Margin = new Thickness(0, 6, 0, 0), VerticalAlignment = VerticalAlignment.Center };
            sessRow.Children.Add(UiKit.Muted($"Активных мобильных устройств: {sessions}   "));
            if (sessions > 0)
            {
                var revBtn = UiKit.SmallButton("Отключить все устройства", "danger");
                revBtn.Click += async (_, _) => { await _win.Api.PostAsync("/api/lan/revoke"); _win.ShowToast("Все мобильные сессии закрыты"); await ShowTabAsync("lan"); };
                sessRow.Children.Add(revBtn);
            }
            left.Children.Add(sessRow);
            Grid.SetColumn(left, 0);
            grid.Children.Add(left);

            var qrCard = new Border
            {
                CornerRadius = new CornerRadius(10),
                BorderThickness = new Thickness(1),
                Padding = new Thickness(12),
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Top,
                Child = new StackPanel
                {
                    Children =
                    {
                        qrImg,
                        new TextBlock { Text = enabled ? "Наведите камеру телефона" : "Включите LAN выше", FontSize = 12, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 6, 0, 0) }
                    }
                }
            };
            qrCard.SetResourceReference(Border.BackgroundProperty, "Panel2Brush");
            qrCard.SetResourceReference(Border.BorderBrushProperty, "LineBrush");
            Grid.SetColumn(qrCard, 2);
            grid.Children.Add(qrCard);

            topSp.Children.Add(grid);
            sp.Children.Add(UiKit.Card(topSp));

            // Внешний доступ вне дома через Cloudflare Tunnel (бесплатно)
            var cfObj = info["cf"] as JsonObject;
            bool cfEnabled = info["cfEnabled"]?.GetValue<bool>() ?? false;
            bool cfRunning = cfObj?["running"]?.GetValue<bool>() ?? false;
            bool cfInstalled = cfObj?["installed"]?.GetValue<bool>() ?? false;
            string cfUrl = cfObj?["url"]?.GetValue<string>() ?? "";
            string cfErr = cfObj?["error"]?.GetValue<string>() ?? "";
            string cfToken = info["cfToken"]?.GetValue<string>() ?? "";

            var cfSp = new StackPanel();
            cfSp.Children.Add(UiKit.SectionTitle("Внешний доступ вне дома (Cloudflare Tunnel)"));
            cfSp.Children.Add(UiKit.Muted("Позволяет заходить с телефона из мобильной сети или вне дома. Используется бесплатный cloudflared на вашем ПК, вход также защищён вашим 6-значным PIN-кодом."));

            if (!cfInstalled)
            {
                var warn = new TextBlock { Text = "Утилита cloudflared не найдена. Установите бесплатно: winget install Cloudflare.cloudflared", FontSize = 12.5, Margin = new Thickness(0, 6, 0, 4), TextWrapping = TextWrapping.Wrap };
                warn.SetResourceReference(TextBlock.ForegroundProperty, "WarnBrush");
                cfSp.Children.Add(warn);
            }

            cfSp.Children.Add(UiKit.Label("Токен туннеля Cloudflare (необязательно: оставьте пустым для быстрого временного адреса trycloudflare.com)"));
            var cfTokBox = UiKit.InputBox(cfToken, mono: true);
            cfSp.Children.Add(cfTokBox);

            var cfBtns = new WrapPanel { Margin = new Thickness(0, 10, 0, 8), VerticalAlignment = VerticalAlignment.Center };
            var cfToggleBtn = UiKit.ActionButton(cfRunning || cfEnabled ? "Остановить внешний туннель" : "Запустить внешний доступ (Cloudflare)", cfRunning || cfEnabled ? "danger" : "primary");
            cfToggleBtn.Margin = new Thickness(0, 0, 10, 0);
            cfToggleBtn.Click += async (_, _) =>
            {
                cfToggleBtn.IsEnabled = false;
                try
                {
                    if (cfRunning || cfEnabled)
                    {
                        await _win.Api.PostAsync("/api/cf/stop");
                        _win.ShowToast("Внешний туннель Cloudflare остановлен");
                    }
                    else
                    {
                        _win.ShowToast("Запускаю Cloudflare Tunnel…");
                        var st = await _win.Api.PostAsync("/api/cf/start", new { token = cfTokBox.Text.Trim() });
                        string u = st?["url"]?.GetValue<string>() ?? "";
                        _win.ShowToast(!string.IsNullOrEmpty(u) ? "Туннель запущен: " + u : "Туннель запущен");
                    }
                    await ShowTabAsync("lan");
                }
                catch (Exception ex) { _win.ShowToast(ex.Message, true); }
                finally { cfToggleBtn.IsEnabled = true; }
            };
            cfBtns.Children.Add(cfToggleBtn);

            if (!string.IsNullOrEmpty(cfUrl))
            {
                var copyCfBtn = UiKit.SmallButton("Копировать внешний URL");
                copyCfBtn.Margin = new Thickness(0, 0, 8, 0);
                copyCfBtn.Click += (_, _) => { Clipboard.SetText(cfUrl); _win.ShowToast("Скопировано: " + cfUrl); };
                cfBtns.Children.Add(copyCfBtn);

                var qrCfBtn = UiKit.SmallButton("Показать QR внешнего URL");
                qrCfBtn.Click += (_, _) =>
                {
                    qrImg.Source = QrCode.RenderImage(cfUrl, scale: 6);
                    _win.ShowToast("QR-код переключён на внешний адрес Cloudflare");
                };
                cfBtns.Children.Add(qrCfBtn);
            }
            cfSp.Children.Add(cfBtns);

            if (!string.IsNullOrEmpty(cfUrl))
            {
                var urlTb = UiKit.SelectableText("Внешний адрес: " + cfUrl, mono: true);
                urlTb.SetResourceReference(TextBox.ForegroundProperty, "OkBrush");
                cfSp.Children.Add(urlTb);
            }
            else if (cfRunning)
            {
                cfSp.Children.Add(UiKit.Muted("Туннель активен (используется ваш токен Cloudflare Zero Trust)."));
            }
            if (!string.IsNullOrEmpty(cfErr))
            {
                var errTb = UiKit.Muted("Ошибка: " + cfErr);
                errTb.SetResourceReference(TextBlock.ForegroundProperty, "BadBrush");
                cfSp.Children.Add(errTb);
            }
            sp.Children.Add(UiKit.Card(cfSp));
        }

        // ---------------- 3. ОБЩИЕ НАСТРОЙКИ, ТЕМЫ И ДАННЫЕ ----------------
        private async Task BuildGeneralSectionAsync(StackPanel sp)
        {
            var s = _win.State?["settings"] as JsonObject;
            if (s == null) return;
            var modelsObj = await _win.Api.GetAsync("/api/models") as JsonObject;
            var models = (modelsObj?["models"] as JsonArray ?? new JsonArray()).OfType<JsonObject>().Select(m => m["name"]?.GetValue<string>() ?? "").Where(x => x.Length > 0).ToList();

            // Тема оформления + явная кнопка сброса темы
            var thSp = new StackPanel();
            thSp.Children.Add(UiKit.SectionTitle("Оформление приложения (8 тем)"));
            var thRow = new WrapPanel { VerticalAlignment = VerticalAlignment.Center };
            var thCombo = UiKit.Combo(); thCombo.Width = 240; thCombo.Margin = new Thickness(0, 0, 8, 0);
            int thIdx = 0, idx = 0;
            foreach (var t in ThemeManager.Themes)
            {
                thCombo.Items.Add(new ComboBoxItem { Content = t.Title, Tag = t.Key });
                if (t.Key == ThemeManager.CurrentKey) thIdx = idx;
                idx++;
            }
            thCombo.SelectedIndex = thIdx;
            thCombo.SelectionChanged += (_, _) =>
            {
                if (thCombo.SelectedItem is ComboBoxItem cbi && cbi.Tag is string k)
                    _win.SetUserTheme(k);
            };
            var resetThemeBtn = UiKit.SmallButton("Сбросить тему к стандартной (Графит)");
            resetThemeBtn.Click += (_, _) => { _win.SetUserTheme("dark"); thCombo.SelectedIndex = 0; };
            thRow.Children.Add(thCombo);
            thRow.Children.Add(resetThemeBtn);
            thSp.Children.Add(thRow);
            sp.Children.Add(UiKit.Card(thSp));

            // Настройки генерации, чата и лимитов ресурсов
            var genSp = new StackPanel();
            genSp.Children.Add(UiKit.SectionTitle("Генерация, чат и пороги ресурсов"));

            var g2 = new Grid();
            g2.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            g2.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(14) });
            g2.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            var colL = new StackPanel();
            colL.Children.Add(UiKit.Label("Адрес Ollama"));
            var ollamaUrl = UiKit.InputBox(s["ollama_url"]?.GetValue<string>() ?? "http://127.0.0.1:11434"); colL.Children.Add(ollamaUrl);
            colL.Children.Add(UiKit.Label("Контекст (num_ctx, токенов)"));
            var numCtx = UiKit.InputBox(s["num_ctx"]?.GetValue<string>() ?? "8192"); colL.Children.Add(numCtx);
            colL.Children.Add(UiKit.Label("Максимум токенов в ответе (num_predict)"));
            var numPred = UiKit.InputBox(s["num_predict"]?.GetValue<string>() ?? "4096"); colL.Children.Add(numPred);
            colL.Children.Add(UiKit.Label("Температура"));
            var tempInp = UiKit.InputBox(s["temperature"]?.GetValue<string>() ?? "0.2"); colL.Children.Add(tempInp);
            colL.Children.Add(UiKit.Label("Дописывать оборванный ответ (auto_continue, раз)"));
            var autoCont = UiKit.InputBox(s["auto_continue"]?.GetValue<string>() ?? "3"); colL.Children.Add(autoCont);
            colL.Children.Add(UiKit.Label("Режим размышления (think — для малого контекста держите off)"));
            var thinkCombo = UiKit.Combo();
            string curThink = s["think"]?.GetValue<string>() ?? "off";
            foreach (var (tk, tl) in new[] { ("off", "Выключено (off)"), ("low", "Коротко (low)"), ("medium", "Средне (medium)"), ("high", "Долго (high)") })
                thinkCombo.Items.Add(new ComboBoxItem { Content = tl, Tag = tk, IsSelected = curThink == tk });
            colL.Children.Add(thinkCombo);

            var colR = new StackPanel();
            colR.Children.Add(UiKit.Label("Модель эмбеддингов для баз знаний"));
            var embCombo = UiKit.Combo();
            string curEmb = s["embed_model"]?.GetValue<string>() ?? "";
            embCombo.Items.Add(new ComboBoxItem { Content = "Не выбрана (поиск по словам FTS5)", Tag = "", IsSelected = string.IsNullOrEmpty(curEmb) });
            foreach (var m in models)
                embCombo.Items.Add(new ComboBoxItem { Content = m, Tag = m, IsSelected = m == curEmb });
            colR.Children.Add(embCombo);
            colR.Children.Add(UiKit.Label("Максимум шагов агента на задачу"));
            var maxSteps = UiKit.InputBox(s["max_steps"]?.GetValue<string>() ?? "30"); colR.Children.Add(maxSteps);
            colR.Children.Add(UiKit.Label("Мин. свободной ОЗУ (ГБ) / Макс. температура GPU (°C) / Мин. диска (ГБ)"));
            var limGrid = new Grid();
            limGrid.ColumnDefinitions.Add(new ColumnDefinition()); limGrid.ColumnDefinitions.Add(new ColumnDefinition()); limGrid.ColumnDefinitions.Add(new ColumnDefinition());
            var minRam = UiKit.InputBox(s["min_free_ram_gb"]?.GetValue<string>() ?? "4"); minRam.Margin = new Thickness(0, 0, 6, 0);
            var maxTemp = UiKit.InputBox(s["max_gpu_temp"]?.GetValue<string>() ?? "85"); maxTemp.Margin = new Thickness(0, 0, 6, 0);
            var minDisk = UiKit.InputBox(s["min_free_disk_gb"]?.GetValue<string>() ?? "5");
            Grid.SetColumn(minRam, 0); Grid.SetColumn(maxTemp, 1); Grid.SetColumn(minDisk, 2);
            limGrid.Children.Add(minRam); limGrid.Children.Add(maxTemp); limGrid.Children.Add(minDisk);
            colR.Children.Add(limGrid);
            colR.Children.Add(UiKit.Label("Папка для новых проектов"));
            var projDir = UiKit.InputBox(s["projects_dir"]?.GetValue<string>() ?? ""); colR.Children.Add(projDir);
            colR.Children.Add(UiKit.Label("Системная инструкция чата по умолчанию"));
            var chatSys = UiKit.InputBox(s["chat_system"]?.GetValue<string>() ?? "", multiline: true, minHeight: 68); colR.Children.Add(chatSys);

            Grid.SetColumn(colL, 0); Grid.SetColumn(colR, 2);
            g2.Children.Add(colL); g2.Children.Add(colR);
            genSp.Children.Add(g2);

            var saveAllBtn = UiKit.ActionButton("Сохранить все настройки", "primary");
            saveAllBtn.HorizontalAlignment = HorizontalAlignment.Left;
            saveAllBtn.Margin = new Thickness(0, 12, 0, 0);
            saveAllBtn.Click += async (_, _) =>
            {
                await _win.Api.PutAsync("/api/settings", new
                {
                    ollama_url = ollamaUrl.Text.Trim(),
                    num_ctx = numCtx.Text.Trim(),
                    num_predict = numPred.Text.Trim(),
                    temperature = tempInp.Text.Trim(),
                    auto_continue = autoCont.Text.Trim(),
                    think = (thinkCombo.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? "off",
                    embed_model = (embCombo.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? "",
                    max_steps = maxSteps.Text.Trim(),
                    min_free_ram_gb = minRam.Text.Trim(),
                    max_gpu_temp = maxTemp.Text.Trim(),
                    min_free_disk_gb = minDisk.Text.Trim(),
                    projects_dir = projDir.Text.Trim(),
                    chat_system = chatSys.Text,
                });
                await _win.RefreshGlobalAsync();
                _win.ShowToast("Настройки сохранены");
            };
            genSp.Children.Add(saveAllBtn);
            sp.Children.Add(UiKit.Card(genSp));

            // Данные, экспорт/импорт чатов, бэкап и выход
            var dataSp = new StackPanel();
            dataSp.Children.Add(UiKit.SectionTitle("Данные, резервные копии и архивы чатов"));
            dataSp.Children.Add(UiKit.Muted($"Каталог базы данных и авто-бэкапов: {_win.State?["dataDir"]?.GetValue<string>()}"));

            var dRow = new WrapPanel { Margin = new Thickness(0, 10, 0, 0) };
            var expChatsBtn = UiKit.ActionButton("Экспорт всех чатов (JSON)");
            expChatsBtn.Margin = new Thickness(0, 0, 8, 8);
            expChatsBtn.Click += async (_, _) =>
            {
                var node = await _win.Api.GetAsync("/api/chats-export");
                var dlg = new SaveFileDialog { Filter = "JSON (*.json)|*.json", FileName = "local-ai-dev-chats.json" };
                if (dlg.ShowDialog(_win) == true && node != null)
                {
                    await File.WriteAllTextAsync(dlg.FileName, node.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
                    _win.ShowToast("Все чаты экспортированы");
                }
            };

            var impChatsBtn = UiKit.ActionButton("Импорт чатов (Local AI Dev / ChatGPT / Claude)");
            impChatsBtn.Margin = new Thickness(0, 0, 8, 8);
            impChatsBtn.Click += async (_, _) =>
            {
                var dlg = new OpenFileDialog { Filter = "JSON (*.json)|*.json", Title = "Выберите файл экспорта чатов (conversations.json)" };
                if (dlg.ShowDialog(_win) == true)
                {
                    var raw = JsonNode.Parse(await File.ReadAllTextAsync(dlg.FileName));
                    var r = await _win.Api.PostAsync("/api/chats-import", raw);
                    await _win.RefreshGlobalAsync();
                    _win.ShowToast($"Импортировано чатов: {r?["chats"]}");
                }
            };

            var wipeEphBtn = UiKit.ActionButton("Стереть все временные чаты");
            wipeEphBtn.Margin = new Thickness(0, 0, 8, 8);
            wipeEphBtn.Click += async (_, _) =>
            {
                var r = await _win.Api.DeleteAsync("/api/chats-ephemeral");
                await _win.RefreshGlobalAsync();
                _win.ShowToast($"Удалено временных чатов: {r?["removed"]}");
            };

            var backupBtn = UiKit.ActionButton("Сделать резервную копию базы");
            backupBtn.Margin = new Thickness(0, 0, 8, 8);
            backupBtn.Click += async (_, _) =>
            {
                var r = await _win.Api.PostAsync("/api/backup");
                _win.ShowToast("Копия создана: " + r?["file"]?.GetValue<string>());
            };

            var quitBtn = UiKit.ActionButton("Закрыть приложение полностью", "danger");
            quitBtn.Margin = new Thickness(0, 0, 0, 8);
            quitBtn.Click += async (_, _) =>
            {
                if (MessageBox.Show(_win, "Полностью закрыть Local AI Dev, выгрузить модель из памяти и остановить фоновый сервер?", "Local AI Dev", MessageBoxButton.YesNo) == MessageBoxResult.Yes)
                    await _win.QuitCompletelyAsync();
            };

            dRow.Children.Add(expChatsBtn);
            dRow.Children.Add(impChatsBtn);
            dRow.Children.Add(wipeEphBtn);
            dRow.Children.Add(backupBtn);
            dRow.Children.Add(quitBtn);
            dataSp.Children.Add(dRow);
            sp.Children.Add(UiKit.Card(dataSp));
        }
    }
}
