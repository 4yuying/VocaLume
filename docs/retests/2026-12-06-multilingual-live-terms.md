# Livestream terms beyond Japanese → Chinese (2026-12-06)

PLaMo 3 Translate 0.8B (Q4_K_M, temperature 0) had a livestream glossary only for
ja→zh and ja→ko. Korean recognition (Zipformer) now reaches the same translator, and
general translation gets several Korean stream words wrong. A Japanese viewer's
glossary of Korean VTuber terms lists the same traps: 配信 is 방송, not 배달;
a live-chat コメント is 채팅, not 댓글; 推し is 최애 or 덕질.

Method: every candidate was translated once without and once with the term, with
the production prompt builder (`buildPlamo3Prompt`). An entry was kept only if the
model got the word wrong without it and right with it. Then all 88 sentences (52 + 32 candidates, 4 guards) were run again with the shipped
table and no hand-fed terms. Every kept term came out as listed below. Still wrong,
with no entry for them: ko→en 덕질 ("doing geeking"), ko→en 슈퍼챗 감사합니다 read as
addressing someone ("Thank you, Super Chat!"), and en→zh "clipping that moment"
(捕捉到那個瞬間).

## Kept (wrong without the term)

| Pair | Source | Without | With |
|---|---|---|---|
| ko→zh | 합방 | 合併 | 聯動直播 |
| ko→zh | 방종할게요 | 放鬆一下 | 關台 |
| ko→zh | 방송 | 節目 | 直播 |
| ko→zh | 덕질 | 玩偶像 | 追星 |
| ko→zh | 클립 | 夾子 | 精華剪輯 |
| ko→zh | 다시보기 / 슈퍼챗 / 채팅 / 최애 / 멤버십 전용 | 回放 / Super Chat / 聊天 / 最愛 / 會員專屬 | 直播存檔 / 超級留言 / 聊天室 / 最推 / 會員限定 |
| ko→ja | 합방 / 방종 / 방송 | 合併 / 早めに寝ます / 放送 | コラボ配信 / 配信終了 / 配信 |
| ko→ja | 채팅 / 다시보기 / 멤버십 전용 / 클립 | チャット / 見逃し配信 / メンバーシップ専用 / クリップ | コメント / アーカイブ / メン限 / 切り抜き |
| ko→en | 합방 / 방종 / 방송 / 다시보기 | merger / go to bed / show / replay | collab stream / end the stream / stream / VOD |
| ja→ko | コメント (live) | 댓글 | 채팅 |
| ja→ko | 推し / 推し活 | 제가 좋아하는 건 / 최애 활동 | 최애 / 덕질 |
| ja→ko | 切り抜き / メン限 / アーカイブ / 同接 / コラボ配信 | 오리기 / 멘 한정 / 아카이브 / 동접 / 콜라보 방송 | 클립 / 멤버십 전용 방송 / 다시보기 / 동시 시청자 / 합방 |
| ja→en | 同接 / メン限 / アーカイブ / 切り抜き / 初見さん | "people who identify with it" / "only on men" / archive / clipping / visitor | concurrent viewers / members-only stream / VOD / clip / first-time viewers |
| zh→ko | 超級留言 / 我推 / 精華剪輯 / 聯動直播 / 直播存檔 | 멋진 댓글 / 내 추천 / 정수 편집 / 연동 방송 / 라이브 녹화본 | 슈퍼챗 / 최애 / 클립 / 합방 / 다시보기 |
| zh→ja | 超級留言 | 素敵なコメント | スパチャ |
| zh→en | 我推 / 超級留言 / 聯動 / 直播存檔 | "My Push" / awesome comment / (dropped) / live archive | oshi / Super Chat / collab / VOD |
| en→zh | superchat / VOD / collab | SuperChat / VOD / 合作 | 超級留言 / 直播存檔 / 聯動直播 |
| en→ja | superchat / VOD | スーパーチャット / VOD | スパチャ / アーカイブ |
| en→ko | VOD / collab | VOD / 협업 | 다시보기 / 합방 |

## Left out (already right, or worse with the term)

- 配信 → 방송 (ja→ko), stream → 直播 / 配信 / 방송, 直播 → 방송, 구독, 시청자, ko→ja 최애 / 덕질,
  ja→en 配信 / スパチャ: already right.
- 최애 → 我推 gave 我的我推; 最推 is used instead.
- zh→ko 留言 → 채팅 gave 채팅창에 채팅을; en→zh chat → 聊天室 turned "read" into 讀取.
- ko→en 덕질: no gender-neutral English term fixed it ("fangirling" works but assumes a gender).
- 파다 (to dig, a fan's word for following someone) is "dig" almost everywhere; not listed.

## Guards (measured with the shipped table)

| Input | Output |
|---|---|
| KBS 방송국에서 일해요. (ko→zh) | 我在 KBS 電視台工作。 (방송국, 방송사, TV, news skip 방송) |
| 그건 방종이에요. (ko→zh) | 那是放縱。 (방종 only as a verb: 방종할, 방종합…) |
| 動画のコメント欄も読んでね。 (ja→ko) | 영상 댓글란도 읽어줘。 (a video's comments stay 댓글) |
| 背中を推してくれてありがとう。 (ja→ko) | 등을 밀어줘서 고마워. (推して is the verb) |
| The river becomes a small stream in summer. (en→zh) | 河流在夏天會變成一條小溪。 |

English terms match whole words only, so VODKA is not VOD.

## Reach

Desktop mode only: PLaMo 3 captions and text, through `plamoLiveTerms` in
`desktop-app/src/main/plamo-3-prompt.ts`. The extension's browser mode (Google)
locks terms for ja→zh only and is unchanged. A personal glossary entry that overlaps
a built-in term replaces it.
