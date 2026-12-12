# Local AI Dev

A local-first Windows 10/11 environment for working with [Ollama](https://ollama.com) models, featuring a native C# / WPF desktop interface and a zero-dependency Node.js core. All chats, projects, and files stay strictly on your machine: the server listens only on `127.0.0.1` and uses zero external npm or NuGet packages.

![Local AI Dev Main Screen](docs/screenshots/app-main.png)

## Key Features

| Area | Capabilities |
|---|---|
| **Chat** | Conversations with local models, file & image attachments (`Ctrl+V` paste), ephemeral incognito chats (never saved to history), chat export & import. |
| **Code** | Autonomous software development (web apps, C#/.NET & Python desktop apps, Node.js services, CLI tools) via a task queue with git checkpoints and rollback. |
| **Vision & Screenshots** | Automatic VRAM model relay: unloads the coding model, loads the vision model to analyze images or Edge CDP browser screenshots (`inspect_visual`), then restores the coding model. |
| **VRAM Efficiency** | Models stay unloaded by default on startup, load only when a chat or task runs, and unload immediately after completion. |
| **Skills & Knowledge Bases** | Built-in GitHub skills browser, ready-to-use templates, scope badges (`Chat` / `Code`), and quick local RAG knowledge bases (embeddings or FTS5 keyword search). |
| **Models & Hardware** | GPU VRAM estimation, automatic context-size tuning, new-model badges for the current year, and benchmark links (Aider, BigCodeBench, OpenRouter). |
| **Mobile LAN & Remote Access** | Lightweight mobile web UI over local Wi-Fi protected by a 6-digit PIN + QR code, plus optional Cloudflare Tunnel for remote access. |
| **Interactive Onboarding** | Built-in 5-step tutorial mini-window on first launch (with a Skip button and anytime access from the sidebar). |

![Interactive Tutorial](docs/screenshots/app-tutorial.png)

## Installation (Windows 10/11)

Download **`LocalAIDevSetup.exe`** (or the full archive) from [Releases](../../releases) and run it:

1. Checks **Node.js 22.13+**, **Ollama**, and **Git**;
2. Lets you pick the installation folder, Desktop / Start Menu shortcuts, and Ollama memory optimizations (`OLLAMA_FLASH_ATTENTION=1`, `OLLAMA_KV_CACHE_TYPE=q8_0`);
3. Installs missing components via `winget` and creates shortcuts.

![Setup Wizard](docs/screenshots/setup-wizard.png)

## Build from Source & Run

Requires **Node.js >= 22.13** and **.NET 10 SDK** (only to compile `LocalAIDev.exe` and `LocalAIDevSetup.exe`):

```powershell
.\build-desktop.ps1 -Shortcut
```

Or run the web core standalone: `start.cmd` or `node src/server.mjs`.  
Core test suite: `node --test`.

Application data is stored in `%LOCALAPPDATA%\LocalAIDev` (`LAD_DATA`), default port `7471` (`LAD_PORT`).

---

<details>
<summary>Русское описание (нажмите, чтобы раскрыть)</summary>

Локальная среда для работы с моделями [Ollama](https://ollama.com) на Windows 10/11 с нативным десктопным интерфейсом (C# / WPF) и локальным Node.js-ядром. Все данные, чаты и файлы проектов хранятся только у вас на диске: сервер слушает `127.0.0.1` и не использует внешние npm- или NuGet-пакеты.

### Основные возможности

| Раздел | Что умеет |
|---|---|
| **Чат** | Диалоги с моделями, вложения (картинки, документы, `Ctrl+V`), временный чат (не сохраняется в истории), экспорт и импорт переписок. |
| **Код** | Автономная разработка веб-, десктоп- (C#/.NET, Python), Node.js- и CLI-приложений по очереди задач с git-контрольными точками и откатом. |
| **Зрение и скриншоты** | Автоматическая эстафета моделей в VRAM (основная выгружается, vision-модель анализирует картинку или скриншот `inspect_visual` из Edge, затем возвращается основная). |
| **Экономия памяти** | По умолчанию модель не загружена в VRAM: она запускается только на время задачи или ответа в чате и сразу выгружается после завершения. |
| **Навыки и базы знаний** | Встроенный браузер навыков GitHub, шаблоны, пометка области действия (`Чат` / `Код`), быстрые базы знаний с поиском по смыслу (embeddings) или словам. |
| **Модели и железо** | Оценка видеопамяти, подбор контекста под GPU, значок новизны для моделей текущего года, ссылки на рейтинги (Aider, BigCodeBench, OpenRouter). |
| **Доступ с телефона** | Лёгкий мобильный веб-интерфейс в локальной сети (LAN) с 6-значным PIN-кодом и QR-кодом, а также опциональный туннель Cloudflare. |
| **Обучение** | Интерактивное пошаговое мини-окно обучения при первом запуске (с возможностью пропустить или открыть повторно из боковой панели). |

### Установка (Windows 10/11)

Запустите графический мастер установки **`LocalAIDevSetup.exe`** (или `Install.cmd`):

1. Проверит наличие **Node.js 22.13+**, **Ollama** и **Git**;
2. Даст выбрать папку установки, ярлыки на Рабочем столе и в меню «Пуск», а также оптимизацию памяти Ollama (`OLLAMA_FLASH_ATTENTION=1`, `OLLAMA_KV_CACHE_TYPE=q8_0`);
3. Установит недостающие компоненты через `winget` и создаст ярлыки.

### Сборка из исходников и запуск

Требуется **Node.js >= 22.13** и **.NET 10 SDK** (только для сборки `LocalAIDev.exe` и `LocalAIDevSetup.exe`):

```powershell
.\build-desktop.ps1 -Shortcut
```

Либо запуск только веб-ядра без нативного окна: `start.cmd` или `node src/server.mjs`.  
Тесты ядра: `node --test`.

Данные приложения хранятся в `%LOCALAPPDATA%\LocalAIDev` (`LAD_DATA`), порт по умолчанию — `7471` (`LAD_PORT`).

</details>

## License

MIT, see [LICENSE](LICENSE).
