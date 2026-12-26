<p align="right"><a href="./README.md">简体中文</a> · <strong>English</strong></p>

# Slipstream

**Select the part that stops you, understand it, and keep reading.**

Slipstream helps Chinese readers with English papers, textbooks, software messages and emails. Select a word, a short passage, a formula or a small image region to see Chinese beside the source. Save useful concepts as local Markdown cards if you like.

**[Next 1.5.0 source preview](./docs/next.md)** lets you ask about a passage or selected words in English or Chinese. Follow up after looking up a term, check the highlighted occurrence in context or select a smaller region of an image. On macOS, apps that support Services can open a reading card from selected text. An optional offline reader is available on Apple silicon Macs running macOS 14 or later. With this reader you can zoom in on detected equations and check symbols against the original image. The downloads and instructions below cover 1.4.0.

## Download

[Stable release: v1.4.0](https://github.com/0boluan0/Slipstream/releases/tag/v1.4.0)

- [macOS 12+, Apple silicon DMG](https://github.com/0boluan0/Slipstream/releases/download/v1.4.0/Slipstream-1.4.0-arm64.dmg): Developer ID signed and Apple notarized.
- [macOS 12+, Intel DMG](https://github.com/0boluan0/Slipstream/releases/download/v1.4.0/Slipstream-1.4.0-x64.dmg): Developer ID signed and Apple notarized.
- [Windows 11 x64 preview installer](https://github.com/0boluan0/Slipstream/releases/download/v1.4.0/Slipstream-Windows-Preview-1.4.0-x64-Setup.exe): unsigned; Windows may show a warning. See the [installation guide](./docs/windows-preview.md#下载与安装).

Drag the Mac app into Applications. The stable app keeps Slipstream's existing settings and update channel. Reading Preview is a separate app with separate settings; saved local cards can be opened in the library. Checksums accompany the installers.

## Get started

1. Choose professional reading and configure one **image-capable API** with its endpoint, model and key.
2. Read the built-in sample, then enable screenshot reading. On Mac, allow Screen Recording and restart the app if requested.
3. Press the capture shortcut shown on the home screen and drag around the part you need. The screen dims and the selected rectangle stays bright. Release to read; Esc cancels.
4. Read the Chinese translation, click a suggested concept or select words in the English view. Close the card to return to the source.

Default capture shortcuts are `Option + Shift + S` on Mac and `Alt + Shift + S` on Windows. Pasting a short passage is also supported.

## Reading tools

Chinese translation appears beside the source. Cards can move, resize, stay on top or collapse. Explanations describe a concept and its role in the selected passage, with source evidence available on demand. Concept suggestions may be empty.

LaTeX is preserved and rendered locally. The screenshot tab lets you compare the original or select another region. Saving cards and maintaining paper-specific symbol references are optional. The main workflow handles a local reading question.

## Data and limitations

Screenshot reading, translation and explanation share your configured service. Only the selected image region is submitted after image reading is enabled; the service may retain requests and charge for them. API keys remain in the main process and use system secure storage.

Saved cards are local Markdown files. Clipboard monitoring is off by default. The app has no accounts, advertising or product analytics. See [privacy and data flow](./docs/PRIVACY.md), [Windows privacy](./docs/windows-privacy.md) and [code signing](./docs/code-signing.md).

Models can misread text, omit symbols or misunderstand context. Dense formulas may fail. Check important notation against the screenshot and include a few necessary surrounding lines when selecting again. Windows preview auto-update and launch-at-login are not available.

## Open source

[Development](./slipstream/README.md) · [Contributing](./CONTRIBUTING.md) · [Changelog](./CHANGELOG.md) · [Report an issue](https://github.com/0boluan0/Slipstream/issues)

Released under the [MIT License](./LICENSE). Include the operating system, reproduction steps and displayed message when reporting a problem; share only the relevant image region.
