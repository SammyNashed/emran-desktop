<p align="center">
  🌐 <strong>English</strong> · <a href="README.ar.md">العربية</a>
</p>

<p align="center">
  <img src="docs/screenshots/icon.png" alt="Emran" width="112" height="112" />
</p>

<h1 align="center">Emran Desktop · عِمران</h1>

<p align="center">
  <strong>Prayer, Qur'an and dhikr on your computer, quietly and offline.</strong><br />
  <sub>The desktop companion to <a href="https://github.com/SammyNashed/Emran">Emran for Android</a>.</sub>
</p>

<p align="center">
  Free and open source. No account, no ads, no tracking.<br />
  In Arabic and English, for Windows and Linux.
</p>

<p align="center">
  <a href="https://github.com/SammyNashed/emran-desktop/releases/latest"><img src="https://img.shields.io/badge/Download-Windows-0F1633?style=for-the-badge&logo=windows&logoColor=white" alt="Download for Windows" /></a>
  <a href="https://github.com/SammyNashed/emran-desktop/releases/latest"><img src="https://img.shields.io/badge/Download-Linux-0F1633?style=for-the-badge&logo=linux&logoColor=white" alt="Download for Linux" /></a>
  <a href="https://t.me/emran_app"><img src="https://img.shields.io/badge/News-Telegram-2AABEE?style=for-the-badge&logo=telegram&logoColor=white" alt="Telegram channel" /></a>
</p>

<p align="center">
  <img src="https://img.shields.io/github/v/release/SammyNashed/emran-desktop?style=flat-square&label=latest&color=0F1633" alt="Latest release" />
  <img src="https://img.shields.io/badge/Windows-10%2B-0F1633?style=flat-square" alt="Windows 10 and newer" />
  <img src="https://img.shields.io/badge/Linux-x86__64-0F1633?style=flat-square" alt="64-bit Linux" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0-0F1633?style=flat-square" alt="GPL-3.0" /></a>
</p>

<p align="center">
  <img src="docs/screenshots/home.webp" alt="Emran Desktop: the countdown to the next adhan, the ayah of the day and today's prayers" width="100%" />
</p>

<br />

## What it does

<table>
  <tr>
    <td width="50%" valign="top" align="center">
      <img src="docs/screenshots/mushaf.webp" alt="The Madinah mushaf open at Al-Fatihah and Al-Baqarah" width="420" /><br />
      <strong>The whole Madinah mushaf</strong><br />
      604 pages as two facing pages, drawn on your computer with the King Fahd Complex font and tajweed colours. Eleven reciters, downloaded a surah at a time; repeat an ayah or a surah, or queue several surahs.
    </td>
    <td width="50%" valign="top" align="center">
      <img src="docs/screenshots/tafsir.webp" alt="Tafsir of Al-Baqarah 2:3 beside the mushaf" width="420" /><br />
      <strong>Tafsir for every ayah</strong><br />
      Click any ayah for its translation and tafsir. Al-Mukhtasar is built in, in Arabic and English; Al-Muyassar, As-Sa'di and Al-Jalalayn download when you ask for them.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top" align="center">
      <img src="docs/screenshots/khatmah.webp" alt="A group khatmah: thirty juz on a shelf of glass volumes" width="420" /><br />
      <strong>Khatmah, alone or with friends</strong><br />
      The 30 juz on a shelf: take one, and it stays yours until you let it go. Invite friends with a code; groups stay in sync with Emran on Android, so phones and computers can share one khatmah.
    </td>
    <td width="50%" valign="top" align="center">
      <img src="docs/screenshots/adhkar.webp" alt="Adhkar: morning, evening, after prayer and Hisn al-Muslim" width="420" /><br />
      <strong>Adhkar and dhikr</strong><br />
      Morning, evening, after prayer and before sleep, and all of Hisn al-Muslim. A masbaha with your own phrases, sahih hadith with search, and a Hijri calendar with the coming occasions.
    </td>
  </tr>
</table>

<br />

## An adhan that stays out of your way

<table>
  <tr>
    <td width="50%" valign="top">
      <ul>
        <li>Prayer times calculated on your computer, with the same maths as the phone app: 17 methods, Shafi'i or Hanafi Asr, high-latitude rules, per-prayer fine-tuning, and 165 built-in cities or your own coordinates.</li>
        <li>The adhan at the exact minute, by Ahmad Alnafys, Mishary Alafasy or Saad Alghamdy: the opening or the whole adhan, and an optional "الصلاة خير من النوم" for Fajr.</li>
        <li>A volume limit, quiet hours (for work or lectures), and a gentle countdown a few minutes before each adhan.</li>
        <li>It lives in the tray with the next prayer and its countdown. Closing the window keeps it running; one click on the Stop card silences an adhan.</li>
      </ul>
    </td>
    <td width="50%" valign="top" align="center">
      <img src="docs/screenshots/settings.webp" alt="Settings: prayer calculation, adhan and general options" width="420" />
    </td>
  </tr>
</table>

<br />

## Install

| System | File |
| :--- | :--- |
| **Windows 10 / 11** | `Emran-<version>-windows-setup.exe` (about 20 MB) |
| **Linux** (any distribution) | `Emran-<version>-linux.AppImage`: make it executable, then run it |
| **Debian, Ubuntu, Mint** | `Emran-<version>-linux.deb` |

All three are on the [latest release](https://github.com/SammyNashed/emran-desktop/releases/latest).

The Windows installer isn't signed yet (certificates are expensive for a free app), so SmartScreen may warn the first time: choose **More info**, then **Run anyway**. The source is all here if you'd like to check what you are running.

Emran tells you, with one quiet notification, when a new version is out. Nothing downloads or installs by itself; you can switch the notice off in Settings.

<br />

## Privacy

Emran collects nothing, shares nothing and sells nothing. There is no account, no analytics, no ads and no crash reporter. Prayer times, the adhan, the mushaf, adhkar and hadith all work with no internet.

It goes online only when you ask it to, or for one small check:

| Connection | When |
| :--- | :--- |
| A reciter's audio (everyayah.com, mp3quran) | When you download a surah to listen to |
| A tafsir pack (sammynashed.github.io) | When you download a tafsir |
| The khatmah relay | While you are in a group khatmah. Everything is encrypted on your computer first, so the relay can't read names or progress |
| GitHub | Every 12 hours, to see if a new version is out (switch it off in Settings) |

<br />

## Help us make it better

Emran Desktop is young, and it improves most when people say what is wrong or missing.

- Message us on the [Telegram channel](https://t.me/emran_app).
- Or [open an issue](https://github.com/SammyNashed/emran-desktop/issues/new). A short description and your system (Windows 11, Ubuntu 24.04…) are enough.
- If Emran is useful to you, a star on this repository helps other people find it.

<br />

## For the curious

<details>
<summary><strong>How the prayer times are checked</strong></summary>

<br />

`core/src/prayer.rs` is a direct port of the Android app's `PrayerTimeCalculator.kt`. `tools/golden/run.sh` compiles that Kotlin file and dumps its output, and `cargo test -p emran-core` compares the port with it to the second across every calculation method, Asr school and high-latitude rule, plus two full years for Aleppo.

</details>

<details>
<summary><strong>How the group khatmah works</strong></summary>

<br />

A group travels as a share code (`EK1:…`, the same format as the phone app) with a random key after `#`. Every member keeps their own copy of the group on a small relay, encrypted with AES-GCM under that key, and reads the others' copies back; copies merge per member per juz. A juz belongs to whoever took it first until they let it go, and finishing a juz never frees it. The rules live in `src-tauri/src/khatmah.rs`, with tests.

</details>

<details>
<summary><strong>Build from source</strong></summary>

<br />

You need Rust, Node.js and, on Linux, the WebKitGTK 4.1, GTK 3, ayatana-appindicator and ALSA development packages.

```sh
npm ci
npx tauri build
```

The app is Tauri 2: `core/` is the prayer maths and Hijri calendar, `src-tauri/` the adhan, tray, mushaf drawing, recitation, tafsir and khatmah, and `ui/` the interface in plain HTML, CSS and JavaScript.

</details>

<br />

## License

GPL-3.0. See [LICENSE](LICENSE).
