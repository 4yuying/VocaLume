import SwiftUI
import UIKit

struct ContentView: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.scenePhase) private var scenePhase
    @State private var model = VocaLumeModel()
    @State private var page: Page = .text
    @State private var copied = false
    @FocusState private var editingInput: Bool

    private enum Page: String, CaseIterable {
        case text = "文字翻譯"
        case live = "即時字幕"

        var icon: String { self == .text ? "character.bubble" : "waveform" }
    }

    private var palette: Palette { Palette(dark: colorScheme == .dark) }
    private var isUsingMicrophone: Bool { model.isListening || model.isStartingListening }
    private var sameLanguage: Bool {
        (page == .live ? .japanese : model.sourceLanguage) == model.targetLanguage
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                header
                pageSelector
                languagePicker
                if let phase = model.phase {
                    Text(phase)
                        .font(.subheadline)
                        .foregroundStyle(palette.secondaryText)
                        .accessibilityIdentifier("native-model-phase")
                }
                if let message = model.errorMessage {
                    Label(message, systemImage: "exclamationmark.circle")
                        .font(.subheadline)
                        .foregroundStyle(palette.primaryText)
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(palette.warning, in: RoundedRectangle(cornerRadius: 12))
                        .accessibilityIdentifier("translation-error")
                }
                if page == .text {
                    textTranslation
                } else {
                    liveCaptions
                }
            }
            .frame(maxWidth: 620)
            .padding(.horizontal, 20)
            .padding(.vertical, 16)
            .frame(maxWidth: .infinity)
        }
        .background(palette.background.ignoresSafeArea())
        .scrollDismissesKeyboard(.interactively)
        .onChange(of: model.translatedText) { copied = false }
        .onChange(of: scenePhase) {
            if scenePhase == .background {
                model.cancel()
            }
        }
    }

    private var header: some View {
        HStack(spacing: 11) {
            Image(systemName: "waveform")
                .font(.system(size: 21, weight: .semibold))
                .frame(width: 42, height: 42)
                .foregroundStyle(.white)
                .background(palette.action, in: RoundedRectangle(cornerRadius: 13))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text("VocaLume")
                    .font(.system(.title2, design: .monospaced, weight: .bold))
                    .accessibilityAddTraits(.isHeader)
                Text("PLaMo 裝置內翻譯")
                    .font(.subheadline)
                    .foregroundStyle(palette.secondaryText)
            }
        }
        .foregroundStyle(palette.primaryText)
    }

    private var pageSelector: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 4) {
                ForEach(Page.allCases, id: \.self, content: pageButton)
            }
            VStack(spacing: 4) {
                ForEach(Page.allCases, id: \.self, content: pageButton)
            }
        }
        .padding(4)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 16))
        .overlay {
            RoundedRectangle(cornerRadius: 16).strokeBorder(palette.separator)
        }
    }

    private func pageButton(_ selection: Page) -> some View {
        let selected = page == selection
        return Button {
            if page == .live && isUsingMicrophone && selection != page {
                model.stopListening()
            }
            editingInput = false
            page = selection
            if selection == .live && model.targetLanguage == .japanese {
                model.targetLanguage = .traditionalChinese
            }
        } label: {
            Label(selection.rawValue, systemImage: selection.icon)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(selected ? .white : palette.primaryText)
                .padding(.horizontal, 10)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(selected ? palette.action : .clear, in: RoundedRectangle(cornerRadius: 12))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier(selection == .text ? "text-page" : "caption-page")
    }

    private var languagePicker: some View {
        VStack(alignment: .leading, spacing: 8) {
            if page == .live {
                Text("日文語音 · Haas-ja")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(palette.secondaryText)
                languageMenu("譯文語言", selection: $model.targetLanguage,
                             options: VocaLanguage.allCases.filter { $0 != .japanese })
            } else {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 10) {
                        languageMenu("原文語言", selection: $model.sourceLanguage)
                        swapButton.frame(maxHeight: .infinity, alignment: .bottom)
                        languageMenu("譯文語言", selection: $model.targetLanguage)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    VStack(alignment: .leading, spacing: 8) {
                        languageMenu("原文語言", selection: $model.sourceLanguage)
                        swapButton
                        languageMenu("譯文語言", selection: $model.targetLanguage)
                    }
                }
            }
            if sameLanguage {
                Text("請選擇不同的原文和譯文語言。")
                    .font(.footnote)
                    .foregroundStyle(palette.secondaryText)
            }
        }
        .disabled(isUsingMicrophone)
    }

    private func languageMenu(_ title: String, selection: Binding<VocaLanguage>,
                              options: [VocaLanguage] = VocaLanguage.allCases) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(palette.secondaryText)
                .accessibilityHidden(true)
            Menu {
                Picker(title, selection: selection) {
                    ForEach(options) { language in
                        Text(language.name).tag(language)
                    }
                }
            } label: {
                HStack(spacing: 6) {
                    Text(selection.wrappedValue.name)
                        .fixedSize(horizontal: true, vertical: false)
                    Spacer(minLength: 2)
                    Image(systemName: "chevron.down")
                        .font(.caption.weight(.semibold))
                        .accessibilityHidden(true)
                }
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(palette.primaryText)
                .padding(.horizontal, 11)
                .frame(minHeight: 44)
                .background(palette.surface, in: RoundedRectangle(cornerRadius: 12))
                .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(palette.separator) }
                .contentShape(Rectangle())
            }
            .accessibilityLabel(title)
            .accessibilityValue(selection.wrappedValue.name)
        }
    }

    private var swapButton: some View {
        Button {
            model.swapLanguages()
        } label: {
            Image(systemName: "arrow.left.arrow.right")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(palette.primaryText)
                .frame(width: 44, height: 44)
                .background(palette.surface, in: RoundedRectangle(cornerRadius: 12))
                .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(palette.separator) }
        }
        .buttonStyle(.plain)
        .accessibilityLabel("互換原文和譯文語言")
    }

    private var textTranslation: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 7) {
                HStack {
                    Text("原文")
                        .font(.headline)
                        .accessibilityAddTraits(.isHeader)
                    Spacer()
                    PasteButton(payloadType: String.self) { entries in
                        model.inputText = entries.joined(separator: "\n")
                    }
                    .labelStyle(.iconOnly)
                    .controlSize(.large)
                    .buttonBorderShape(.roundedRectangle(radius: 9))
                    .accessibilityLabel("貼上原文")
                }
                ZStack(alignment: .topLeading) {
                    if model.inputText.isEmpty {
                        Text("輸入或貼上要翻譯的文字")
                            .foregroundStyle(palette.secondaryText)
                            .padding(.leading, 5)
                            .padding(.vertical, 8)
                            .allowsHitTesting(false)
                            .accessibilityHidden(true)
                    }
                    TextEditor(text: $model.inputText)
                        .font(.body)
                        .frame(minHeight: 104)
                        .scrollContentBackground(.hidden)
                        .focused($editingInput)
                        .accessibilityLabel("輸入要翻譯的原文")
                        .accessibilityIdentifier("source-text")
                }
            }
            .padding(14)
            .background(palette.surface, in: RoundedRectangle(cornerRadius: 16))
            .overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(palette.separator) }

            primaryButton(model.isTranslating ? "翻譯中…" : "翻譯",
                          icon: "arrow.right", busy: model.isTranslating) {
                editingInput = false
                model.translateText()
            }
            .disabled(model.isBusy || sameLanguage
                      || model.inputText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .accessibilityIdentifier("translate")

            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("譯文")
                        .font(.headline)
                        .accessibilityAddTraits(.isHeader)
                    Spacer()
                    if !model.translatedText.isEmpty {
                        Button {
                            UIPasteboard.general.string = model.translatedText
                            copied = true
                        } label: {
                            Label(copied ? "已複製" : "複製譯文",
                                  systemImage: copied ? "checkmark" : "document.on.document")
                                .font(.subheadline.weight(.semibold))
                                .frame(minHeight: 44)
                        }
                        .accessibilityIdentifier("copy-translation")
                    }
                }
                if model.translatedText.isEmpty {
                    Text("譯文會顯示在這裡")
                        .foregroundStyle(palette.secondaryText)
                } else {
                    Text(model.translatedText)
                        .textSelection(.enabled)
                        .accessibilityIdentifier("translation")
                }
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(palette.translationBand, in: RoundedRectangle(cornerRadius: 16))
        }
        .foregroundStyle(palette.primaryText)
    }

    private var liveCaptions: some View {
        VStack(alignment: .leading, spacing: 12) {
            primaryButton(model.isStartingListening ? "取消準備"
                          : model.isListening ? "停止收音" : "開始收音",
                          icon: model.isListening ? "stop.fill" : "mic.fill",
                          busy: model.isStartingListening) {
                if isUsingMicrophone {
                    model.stopListening()
                } else {
                    model.startListening()
                }
            }
            .disabled(sameLanguage || (model.isBusy && !isUsingMicrophone))
            .accessibilityIdentifier("toggle-microphone")
            Text("請讓麥克風聽到日文語音，例如用另一台裝置外放直播。")
                .font(.footnote)
                .foregroundStyle(palette.secondaryText)

            VStack(alignment: .leading, spacing: 1) {
                captionBand("原文", text: model.captionSource,
                            placeholder: "等待語音", identifier: "live-source")
                captionBand("譯文", text: model.captionTranslation,
                            placeholder: "等待翻譯", identifier: "live-translation",
                            isTranslation: true)
            }
            .background(palette.separator)
            .clipShape(RoundedRectangle(cornerRadius: 16))
            .overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(palette.separator) }

            if let duration = model.lastCaptionTime {
                let time = duration.components
                let seconds = Double(time.seconds) + Double(time.attoseconds) / 1e18
                Text("辨識＋翻譯：\(seconds.formatted(.number.precision(.fractionLength(1)))) 秒")
                    .font(.footnote.monospacedDigit())
                    .foregroundStyle(palette.secondaryText)
                    .accessibilityIdentifier("native-caption-latency")
            }
        }
    }

    private func captionBand(_ title: String, text: String, placeholder: String,
                             identifier: String, isTranslation: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(palette.secondaryText)
                .accessibilityAddTraits(.isHeader)
            Text(text.isEmpty ? placeholder : text)
                .font(.title3.weight(isTranslation ? .semibold : .regular))
                .foregroundStyle(text.isEmpty ? palette.secondaryText : palette.primaryText)
                .textSelection(.enabled)
                .accessibilityIdentifier(identifier)
        }
        .padding(16)
        .padding(.leading, 4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(isTranslation ? palette.translationBand : palette.surface)
        .overlay(alignment: .leading) {
            Rectangle()
                .fill(isTranslation ? palette.captionAccent : palette.separator)
                .frame(width: 4)
                .accessibilityHidden(true)
        }
    }

    private func primaryButton(_ title: String, icon: String, busy: Bool,
                               action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 9) {
                if busy {
                    ProgressView().tint(.white).accessibilityHidden(true)
                } else {
                    Image(systemName: icon).accessibilityHidden(true)
                }
                Text(title)
            }
            .font(.headline)
            .padding(.vertical, 7)
            .frame(maxWidth: .infinity, minHeight: 48)
        }
        .buttonStyle(.borderedProminent)
        .buttonBorderShape(.roundedRectangle(radius: 13))
        .tint(palette.action)
    }
}

private struct Palette {
    let dark: Bool

    var background: Color { dark ? Color(red: 0.058, green: 0.075, blue: 0.125) : Color(red: 0.94, green: 0.95, blue: 0.98) }
    var surface: Color { dark ? Color(red: 0.102, green: 0.125, blue: 0.19) : .white }
    var translationBand: Color { dark ? Color(red: 0.08, green: 0.22, blue: 0.21) : Color(red: 0.87, green: 0.95, blue: 0.925) }
    var primaryText: Color { dark ? Color(red: 0.925, green: 0.94, blue: 1) : Color(red: 0.105, green: 0.14, blue: 0.23) }
    var secondaryText: Color { dark ? Color(red: 0.69, green: 0.74, blue: 0.84) : Color(red: 0.26, green: 0.31, blue: 0.42) }
    var separator: Color { dark ? Color(red: 0.23, green: 0.29, blue: 0.38) : Color(red: 0.79, green: 0.82, blue: 0.88) }
    var action: Color { Color(red: 0.27, green: 0.28, blue: 0.59) }
    var captionAccent: Color { dark ? Color(red: 0.41, green: 0.73, blue: 0.63) : Color(red: 0.18, green: 0.49, blue: 0.40) }
    var warning: Color { dark ? Color(red: 0.26, green: 0.2, blue: 0.11) : Color(red: 1, green: 0.93, blue: 0.77) }
}
