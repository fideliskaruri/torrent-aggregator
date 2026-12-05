# Release language and anime acquisition

Current overview for 0.4.7. This supersedes the older “English audio OR English subtitles is enough” grab-ladder description. The owner can choose English, the anime/original policy, or any-language behavior in Settings; requested preference and proof confidence are different facts.

## English-first anime

- Search enabled eligible source tiers and bounded work aliases/coordinate queries for English dub/audio evidence before using fallback.
- English subtitles do not establish English audio. Generic MULTi/dual labels are not a guarantee that English is one of the tracks.
- Provider detail/category/description evidence can identify a clearly incompatible release even when its title sounds multilingual. A French/Japanese-only release is not an English dub.
- A failed, partial, truncated, busy, timed-out or unresolved English search/probe does not prove that no English source exists. Retry/evidence policy remains active.
- Swarm/listed seed eligibility, hard minimum resolution, exact work/episode mapping, unsafe files, ownership and blocks remain constraints. Higher advertised seeds do not by themselves justify overriding English preference.
- Japanese fallback follows the existing exhausted-English/evidence policy. Unrelated foreign audio is not automatically Japanese fallback.
- Explicit any-language/other-language settings and manual source actions retain their separate contracts; do not silently rewrite user settings during a source fix.

## Evidence before and after download

Source labels, uploader descriptions and provider metadata are pre-download evidence. None can guarantee every third-party upload's actual tracks. Jellyfin can later inspect the indexed file's MediaStreams; that inspection occurs after local download/publication/indexing and is not the acquisition search itself.

No mandatory ffmpeg/ffprobe scan or hidden staged audio download was introduced by 0.4.7. Normal completion trusts authenticated torrent pieces plus continuous ownership when eligible; this authenticates the chosen torrent's bytes, not whether its uploader truthfully described the audio.

The early [0.4.1 acquisition record](anime-english-acquisition.md) proved policy/search cases, not decoded media. Later provider-evidence and real-audio work followed; [Classroom end-to-end evidence](classroom-real-audio-e2e-20261121.md) records its dated actual scope. Do not use an early green source-label test as proof that a later real episode contains English. The 0.4.7 release's fresh test media was generated; it is not a new public-anime audio verification run.

See [current app state](current-state.md), [release verification](release-0.4.7-verification.md), `Targets/DiscoveryPlan.cs`, Find/Plan language policy and `Api/JellyfinLibrarySync.cs`. Old audio plans retain their design history; they do not override the shipped policy.
