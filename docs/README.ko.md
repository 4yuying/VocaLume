<p align="center">
  <img src="./brand/VocaLume-icon-original.png" width="96" height="96" alt="VocaLume 로고: 파란색 「中」 말풍선과 민트색 「あ」 말풍선, 옆에 음파">
</p>

<h1 align="center">VocaLume</h1>

<p align="center">
  <strong>어떤 방송이든 이해하고, 어떤 언어로든 답장하세요.</strong><br>
  내 컴퓨터에서 실행되는 무료 이중 언어 자막, 채팅 번역, 답장 초안 번역. 라이브 방송, 영상, 대화에 사용할 수 있습니다.
</p>

<p align="center">
  <a href="https://github.com/4yuying/VocaLume/releases/tag/5.0.0"><img src="https://img.shields.io/github/v/release/4yuying/VocaLume?label=release" alt="최신 릴리스"></a>
  <a href="https://github.com/4yuying/VocaLume/actions/workflows/compatibility.yml"><img src="https://github.com/4yuying/VocaLume/actions/workflows/compatibility.yml/badge.svg" alt="호환성 및 안정성 검사"></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS-informational" alt="플랫폼: Windows, macOS">
  <img src="https://img.shields.io/badge/status-stable-brightgreen" alt="상태: 안정 버전">
</p>

<p align="center">
  <a href="#다운로드">다운로드</a> ·
  <a href="#빠른-시작">빠른 시작</a> ·
  <a href="#기능">기능</a> ·
  <a href="https://vocalume.4yuying.tech/#demo">데모 영상</a> ·
  <a href="./installation.md">설치 가이드(영어)</a> ·
  <a href="./README.md">문서</a><br>
  <a href="../README.md">English</a> · <a href="./README.zh-TW.md">繁體中文</a> · <a href="./README.zh-CN.md">简体中文</a> · <a href="./README.ja.md">日本語</a>
</p>

[![일본어 YouTube 라이브 방송에서 실행 중인 VocaLume: 영상 위에 일본어와 번체 중국어 이중 자막이 표시되고, 오른쪽 채팅창의 각 메시지 아래에 번역이 표시됩니다. 클릭하면 VocaLume 웹사이트에서 데모 영상을 볼 수 있습니다.](https://vocalume.4yuying.tech/assets/demo-poster.png)](https://vocalume.4yuying.tech/#demo)

<p align="center"><sub>▶ VocaLume 웹사이트에서 <a href="https://vocalume.4yuying.tech/#demo">데모 영상 보기</a>.<br>방송 클립: <a href="https://www.youtube.com/watch?v=KISmMEKMBjk&t=1465s">鹿乃まほろ / Kano Mahoro · 원본 방송 ↗</a> · #まほろくりっぷ<br>방송 영상과 자막은 실제 녹화이며, 브라우저·채팅·시청자 수는 재현 화면입니다. 비공식이며 방송인과의 제휴나 추천 관계가 없습니다.</sub></p>

VocaLume은 데스크톱 앱과 브라우저 확장 프로그램으로 구성됩니다. 앱은 컴퓨터에서 재생되는 소리를 듣고 두 언어로 된 자막을 실시간으로 보여 줍니다. 확장 프로그램은 지원 사이트의 게시물, 제목, 채팅을 번역하고, 직접 쓴 초안을 다른 언어로 바꿔 줍니다. 보낼지는 **사용자가 직접** 결정합니다. 로컬 모드에서는 음성 인식과 번역이 모두 내 컴퓨터에서 실행되므로 계정도 유료 API도 필요 없으며, 메시지를 대신 보내는 일은 절대 없습니다.

음성, 읽기, 입력의 번역 언어는 각각 따로 고를 수 있습니다.

**최근 업데이트**

- **[5.0.0](./releases/5.0.0.md)** · 언어별로 음성 인식 모델을 기억합니다. 말을 시작할 때 첫 자막이 더 빨리 나타나며, 같은 브라우저 세션에서 페이지를 새로고침하면 번역을 다시 사용할 수 있습니다.
- **[4.9.1](./releases/4.9.1.md)** · 원문과 번역을 함께 볼 때 같은 짧은 문단이 여러 번 나오면 첫 문단이 사라져도 다시 스크롤해 돌아왔을 때 나머지 문단에 번역이 표시됩니다. YouTube 플레이어가 바뀌면 이전 플레이어에서 늦게 도착한 소리를 버립니다. 녹음을 멈춰도 직접 조절한 음량이 유지됩니다. 데스크톱 앱의 의존 패키지 보안 문제도 수정했습니다.
- **[4.9.0](./releases/4.9.0.md)** · 일본어 자막을 쉬는 지점에서 더 안정적으로 나누고, 음성이 없으면 자막을 자동으로 숨깁니다. 원문과 번역문의 글꼴, 채팅 번역문의 색상을 고를 수 있습니다. 웹페이지는 화면에 보이는 문단과 선택한 텍스트를 먼저 번역하며, 지원되는 Apple Silicon Mac에서는 여러 문단을 동시에 번역할 수 있습니다.
- **[4.8.0](./releases/4.8.0.md)** · 번역을 끄고 원문만 볼 수 있습니다. YouTube에서는 탭의 다른 소리 없이 영상 소리만 자막으로 만들 수 있습니다. 끌어서 옮기는 플로팅 자막을 더 많은 사이트에서 지원합니다.
- **[4.7.0](./releases/4.7.0.md)~[4.7.2](./releases/4.7.2.md)** · 라이브 방송 URL 자막, 음성 답장, 페이지·만화·PDF 번역, 선택형 Hy-MT3 1.8B 모델, 원문 SRT 내보내기.

앱과 확장 프로그램을 함께 업데이트하세요. 전체 목록은 [변경 기록](../CHANGELOG.md)에 있습니다.

## 다운로드

**최신 버전: [VocaLume 5.0.0](https://github.com/4yuying/VocaLume/releases/tag/5.0.0)**. 내 컴퓨터에 맞는 파일을 고르세요. *Source code* 압축 파일은 필요 없습니다.

**Apple Silicon Mac 업데이트 안내**　기존 VocaLume.app을 교체하기 전에 복사본을 보관하세요. 기존 앱에 포함된 Haas-ja를 쓰려면 새 앱의 모델 화면에서 해당 Q5 또는 Q8 옆의 가져오기를 누르고 복사해 둔 앱을 선택하세요.

| 내 컴퓨터 | 설치 파일 |
| --- | --- |
| Windows x64 | [VocaLume.Setup.5.0.0.exe](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume.Setup.5.0.0.exe) |
| Mac · Apple Silicon (M1–M5) | [VocaLume-5.0.0-arm64.dmg](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume-5.0.0-arm64.dmg) |
| Mac · Intel | [VocaLume-5.0.0.dmg](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume-5.0.0.dmg) |
| 브라우저 확장 프로그램 · Windows (Chrome／Edge) | [vocalume-extension-windows.zip](https://github.com/4yuying/VocaLume/releases/download/5.0.0/vocalume-extension-windows.zip) |
| 브라우저 확장 프로그램 · 공용 (Chrome／Edge／Opera GX, Windows 연결 도구 포함) | [vocalume-extension.zip](https://github.com/4yuying/VocaLume/releases/download/5.0.0/vocalume-extension.zip) |
| 브라우저 확장 프로그램 · Firefox 140 이상(페이지·채팅 번역, 탭 음성 자막 미지원, [임시 설치](./firefox-extension-install.md)) | [vocalume-extension-firefox.zip](https://github.com/4yuying/VocaLume/releases/download/5.0.0/vocalume-extension-firefox.zip) |
| Linux x64 · 실험적 | [VocaLume-5.0.0.AppImage](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume-5.0.0.AppImage) |

Mac 종류는 이 Mac에 관하여에서 확인하세요. Mac 앱은 임시 서명되었으며 Apple 공증을 받지 않았습니다. Windows 설치 파일은 서명되지 않았습니다. 릴리스 페이지의 `SHA256SUMS.txt`로 다운로드한 파일을 확인하세요([방법, 영어](./installation.md#verify-downloads)).

## 빠른 시작

1. **데스크톱 앱을 설치**하고 음성 언어를 선택하세요. 모델 화면에서 필요한 음성 인식 모델을 내려받고 사용을 누르세요. 번역 자막이 필요하면 번역 모델도 선택하세요.
2. **웹사이트에서 쓰려면 확장 프로그램도 추가합니다.** ZIP을 계속 보관할 폴더에 압축 해제하고, `chrome://extensions`(Chrome), `edge://extensions`(Edge) 또는 `opera://extensions`(Opera GX)를 연 뒤 **개발자 모드**를 켜고 **압축해제된 확장 프로그램을 로드합니다**를 선택합니다.
3. **확장 프로그램과 앱을 한 번 연결**하면 브라우저 자막에서 로컬 엔진을 쓸 수 있습니다: [Mac](./installation.md#connect-the-mac-app) · [Windows](./installation.md#connect-the-windows-app) (영어).
4. **영상을 재생하고 자막을 시작**하거나, 지원 사이트에서 텍스트 번역을 켭니다. 번역된 답장을 확인한 뒤 직접 보내세요.

[설치 단계(영어)](./installation.md) · [문제 해결(영어)](./installation.md#troubleshooting) · [확장 프로그램과 API 설정(영어)](./extension-guide.md)

## 기능

| | 할 수 있는 일 |
| --- | --- |
| **듣기** | 컴퓨터에서 나오는 모든 소리를 실시간 이중 언어 자막으로. 자막 그룹은 1개 또는 4개 중에서 고를 수 있습니다. YouTube **CC 모드**는 영상 자체의 자막을 번역합니다. 앱에 YouTube, Twitch, Kick, TwitCasting 라이브 방송 URL을 붙여넣거나, YouTube 영상 소리만 자막으로 만들 수도 있습니다. |
| **읽기** | YouTube, X, Discord, Twitch 등 지원 사이트에서 게시물, 제목, 채팅 메시지 아래에 번역을 표시합니다. |
| **답장하기** | 익숙한 언어로 입력하고 번역 버튼(또는 Tab)을 누르면 사이트의 입력창 안에서 상대방의 언어로 바뀝니다. 자동으로 보내지 않습니다. |
| **말하기** | 음성 답장에서 녹음을 시작하고 말을 마친 뒤 녹음을 멈추면 번역을 소리 내어 읽습니다. 가상 마이크로 보내면 Zoom, Meet, Discord 상대도 들을 수 있습니다. |
| **더 읽기** | 페이지 전체(Alt+A), 선택 영역(Alt+S), Netflix·Prime Video·Crunchyroll 등의 자막, 만화 말풍선(Alt+M), PDF를 번역합니다. 사이트별 용어집도 쓸 수 있습니다. |
| **파일 자막** | 음성·영상 파일을 자막으로 만들고 원문, 번역문 또는 둘 다 SRT로 내보냅니다. |
| **휴대폰으로 보기** | Tailscale Serve 비공개 링크와 페어링 코드로 휴대폰에서 실시간 자막과 텍스트 번역을 사용합니다. |
| **방송하기** | OBS 브라우저 소스나 텍스트 파일로 자막을 표시합니다. Windows에서는 OBS 텍스트 소스로 바로 보낼 수도 있습니다. 번역만 또는 원문과 번역을 함께 표시할 수 있습니다. |
| **맞춤 설정** | 채널별로 방송인 이름, 게임 용어, 방송 용어를 설정하고 자막 글꼴, 색상, 외곽선, 배경을 바꿀 수 있습니다. |
| **엔진 선택** | 로컬 모델(PLaMo 3 Translate, Hy-MT3 1.8B, SenseVoice, Haas-ja, Qwen3-ASR) 또는 선택적으로 내 Gemini, OpenAI, Claude, 호환 API 키를 사용할 수 있습니다. |

<table>
  <tr>
    <td width="50%"><a href="https://vocalume.4yuying.tech/#demo"><img src="https://vocalume.4yuying.tech/assets/chat-poster.jpg" alt="Discord 채팅 재현 화면: 일본어 메시지 아래에 중국어 번역이 표시되고, 「中 → 日」 버튼으로 사용자의 초안을 일본어로 변환"></a></td>
    <td width="50%"><a href="https://vocalume.4yuying.tech/#demo"><img src="https://vocalume.4yuying.tech/assets/obs-poster.jpg" alt="OBS 방송 재현 화면: 방송인의 일본어 음성이 일본어와 번체 중국어 자막으로 표시되고, 시청자의 영어·중국어·한국어 채팅이 일본어로 번역되어 방송인에게 보임"></a></td>
  </tr>
  <tr>
    <td align="center"><sub><strong>다른 언어로 답장</strong> · 채팅 데모</sub></td>
    <td align="center"><sub><strong>방송인을 위한 양방향 번역</strong> · OBS 데모</sub></td>
  </tr>
</table>

## 지원 환경과 요구 사항

| | 상태 |
| --- | --- |
| **Windows x64** | 데스크톱 앱과 확장 프로그램. 로컬 연결은 Chrome과 Edge에서 확인했습니다([검수 보고서](./reports/windows-acceptance-2026-11-06.md)). |
| **macOS** | Apple Silicon 및 Intel 빌드. Chrome과 Opera GX에서 연결을 확인했습니다. Apple Silicon Mac과 Windows x64에서는 Haas-ja와 Qwen3-ASR을 따로 내려받을 수 있습니다. |
| **Linux x64** | 실험적. 단독 앱 또는 브라우저 전용 모드로 사용할 수 있습니다. |
| **iPhone** | 테스트 중이며 소스에서 빌드해야 합니다. 네이티브 앱([`iphone-app/`](../iphone-app/))과 YouTube 자막 웹 앱([`youtube-pwa/`](../youtube-pwa/)). |
| **브라우저 전용 자막** | WebGPU와 네트워크 번역이 필요합니다. |
| **인터페이스 언어** | English, 繁體中文, 简体中文, 日本語, 한국어. 앱과 확장 프로그램을 연결하면 인터페이스 언어가 동기화되며, 공식 웹사이트에서도 확장 프로그램이 켜져 있으면 함께 동기화됩니다. 번역 언어는 따로 설정합니다. |

속도는 컴퓨터 성능과 그때의 부하에 따라 다릅니다. 모델은 처음 사용할 때 내려받으며 각각 별도의 라이선스가 있습니다.

## 개인정보

로컬 모드에서는 음성, 자막, 초안이 모두 내 컴퓨터에서 처리됩니다. 브라우저 전용 번역이나 직접 켠 클라우드 엔진을 사용하면 번역할 음성이나 텍스트가 해당 제공업체로 전송되며, 그 업체의 개인정보 약관과 요금이 적용됩니다. VocaLume은 사용자를 대신해 글을 올리거나 메시지를 보내지 않습니다. 문제를 신고할 때 비밀번호나 API 키를 포함하지 마세요. 자세한 내용은 [개인정보 안내(영어)](./legal/privacy.md)를 참고하세요.

## 보장하는 것과 보장하지 않는 것

- **인식과 번역이 틀릴 수 있습니다.** 중요한 내용은 원문과 비교해 확인하세요. 사람 이름, 대명사, 속어는 특히 주의가 필요합니다.
- **음성 답장**은 macOS 26에서 지원되는 모든 언어를 인식합니다. Windows와 이전 Mac에서는 자막 인식 엔진을 사용하므로 자막 언어만 인식할 수 있습니다. Windows 음성 출력은 실기기에서 아직 확인하지 않았습니다.
- **자동 검사는 사람의 검토가 아닙니다.** 품질 결과는 특정 언어 조합과 기기를 대상으로 하며 모든 환경을 보장하지 않습니다. [품질 결과와 한계](./quality/README.md)를 참고하세요.
- **설치 파일은 서명되지 않았습니다.** 코드 서명이 완료될 때까지 처음 설치할 때 시스템 경고가 나타납니다.

## 새 소식 받기

- **릴리스 알림:** [GitHub 프로젝트](https://github.com/4yuying/VocaLume)에서 **Watch → Custom → Releases → Apply**를 선택하면 새 버전 알림을 받습니다. ⭐ Star는 북마크일 뿐 알림은 오지 않습니다.
- **변경 기록:** [CHANGELOG.md](../CHANGELOG.md)와 [릴리스 노트](./releases/README.md)(이전 버전으로 되돌리는 방법 포함).
- **업데이트:** 오디오 캡처를 먼저 멈춘 뒤 새 버전을 그대로 설치하세요([자세히, 영어](./installation.md#updating)).

## 피드백과 참여

[문제 신고 또는 기능 제안](https://github.com/4yuying/VocaLume/issues/new/choose). 운영체제, VocaLume 버전, 선택한 언어, 무슨 일이 있었는지 함께 적어 주세요.

### `main`에 병합된 기여

- [**humanNoC3**](https://github.com/humanNoC3)는 [#74](https://github.com/4yuying/VocaLume/pull/74)에서 플레이어 전환과 광고 등을 테스트하는 방법과 사례를 제안했습니다. [#78](https://github.com/4yuying/VocaLume/pull/78)에서는 이 제안 중 [프로젝트에 맞게 수정한 테스트](https://github.com/4yuying/VocaLume/commit/1a97bdfaf33b80790a18d0e0a5487ee6c33452b9)만 병합했습니다.
- [**skytale-bot**](https://github.com/skytale-bot)은 자동 유지 관리 작업의 일환으로 [#77](https://github.com/4yuying/VocaLume/pull/77)을 제출했습니다. [커밋 `088db0e`](https://github.com/4yuying/VocaLume/commit/088db0e184c5eda3c0c8e5dae77ee5e564c6553d)에서 데스크톱 앱의 잠금 파일에 지정된 `ws` 버전을 8.23.1에서 8.23.4로 업데이트했습니다.

[기여자와 기여 내용](../CONTRIBUTORS.md)에서 버그 신고, 질문, 기반이 된 프로젝트도 확인할 수 있습니다.

<details>
<summary><strong>개발자용:</strong> 저장소 구조, 빌드, 테스트</summary>

| 폴더 | 내용 |
| --- | --- |
| [`extension/`](../extension/) | 브라우저 확장 프로그램과 native messaging 연결 |
| [`desktop-app/`](../desktop-app/) | Electron 데스크톱 앱과 로컬 음성／번역 엔진 |
| [`website/`](../website/) | 다국어 제품 웹사이트와 설치 페이지 |
| [`docs/`](./) | 가이드, 릴리스 노트, 품질 보고서, 법적 고지 |
| [`scripts/`](../scripts/) | 패키징과 유지 보수 |

[개발 가이드(영어)](./development.md)부터 시작하세요. Windows: [설정 및 문제 해결](./windows-repair.md) · [성능 보고서](./reports/windows-validation-2026-11-06.md). 릴리스 빌드는 [`release`](../.github/workflows/release.yml)와 [`beta`](../.github/workflows/beta.yml) 워크플로에서 만들어지며, [`compatibility`](../.github/workflows/compatibility.yml)가 안정성 검사를 실행합니다.

</details>

## 라이선스와 크레딧

VocaLume의 독자적인 부분은 [VocaLume Noncommercial License 1.0](../LICENSE)에 따라 **비상업적** 용도로만 무료로 사용할 수 있습니다. 상업적 이용과 재판매는 사전 서면 허가가 필요하며, 파생 버전은 README와 정보 화면에 VocaLume을 표기해야 합니다. 데스크톱 구성 요소 일부는 [LiveTranslate](https://github.com/rioX432/live-translate)에서 파생되었으며 해당 MIT 라이선스를 유지합니다. 모델과 기타 서드파티 코드는 각자의 라이선스를 따릅니다([서드파티 고지](./legal/third-party-notices.md)). 라이선스의 정식 문구는 영어 원문입니다.
