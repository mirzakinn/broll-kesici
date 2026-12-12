# B-roll kesici

> **In English:** A small local tool for macOS that cuts B-roll clips out of long camera recordings without re-encoding and files them into categorized folders. It shows the keyframes where a lossless cut can start, so each clip begins exactly where you mark it. Built with the Python standard library, plain JavaScript and ffmpeg; the interface is in Turkish.

Uzun kamera kayıtlarından B-roll klipleri çıkaran ve bunları kategorilere göre klasörleyen, bilgisayarında çalışan küçük bir araç.

Uzun bir vlog ya da aksiyon kamerası kaydında genelde işe yarayan birkaç an vardır. Bu araçla kaydı hızlıca tarar, iyi anları işaretler ve etiketlersin. Her an ayrı bir klip olarak doğru klasöre kaydedilir. Video yeniden sıkıştırılmadığı için kalite orijinaliyle aynı kalır ve kesim çok kısa sürer.

## Özellikler

- **Kayıpsız kesim:** `ffmpeg -c copy` kullanır. Orijinal kodek, çözünürlük ve kalite korunur.
- **Net başlangıç noktası:** Kayıpsız kesim yalnızca anahtar karelerden başlayabilir. Zaman çizelgesi bu kareleri gösterir, başlangıç da onlara oturur. Böylece klip tam gördüğün kareden başlar. Anahtar kareler MP4 dizininden okunduğu için videonun tamamı taranmaz.
- **Yakınlaştırılabilir zaman çizelgesi:** Zaman cetveli ve küçük kareler vardır. Yakınlaştırınca küçük kareler anahtar karelerle hizalanır. Kliplerin kenarları sürüklenebilir.
- **Kategorili arşiv:** Kategori ve alt kategori klasör olur. İsteğe bağlı etiketler ve tarih dosya adına yazılır:
  `Çalışma/Kod çalışması/odakli_yakin_2026-11-20_01.mp4`
- **Büyük dosyalar:** Video hiçbir yere yüklenmez ya da kopyalanmaz. Tarayıcı, HTTP Range istekleriyle yalnızca gereken kısımları okur.
- **DJI desteği:** Varsa düşük çözünürlüklü `.LRF` dosyasını önizleme için kullanır, kesimi orijinal dosyadan yapar. Çekim tarihini dosya adından alır. DJI'ın veri izlerini ve kapak görüntüsünü kliplere eklemez.
- **Takip:** Daha önce klip kestiğin videolar listede işaretlenir.
- **Önizleme kopyası:** Tarayıcı bir videoyu oynatamazsa 720p bir kopya oluşturulabilir.

## Gereksinimler

- macOS (Apple Silicon'da denendi)
- Python 3 (ek paket gerekmez; 3.14 ile denendi)
- `ffmpeg` ve `ffprobe`: `brew install ffmpeg`
- Tarayıcıda kullanmak için Chrome (Safari'de denenmedi)
- Mac uygulamasını derlemek için Apple Command Line Tools: `xcode-select --install` (Xcode gerekmez)

## Kurulum ve kullanım

```sh
git clone https://github.com/mirzakinn/broll-kesici.git
cd broll-kesici
python3 server.py --open
```

Finder'da `baslat.command` dosyasına çift tıklayarak da açabilirsin. Uygulama `http://127.0.0.1:8765` adresinde, yalnızca kendi bilgisayarından erişilecek şekilde çalışır.

### Mac uygulaması

Aynı arayüzü tarayıcı ve terminal açmadan, kendi penceresinde kullanmak için:

```sh
./desktop/build.sh
```

Uygulama `build/B-roll kesici.app` olarak oluşur; **Uygulamalar** klasörüne taşıyabilirsin. macOS'in kendi WebKit'ini kullandığı için boyutu 1 MB'ın altındadır. Python ve ffmpeg bilgisayarda kurulu olmalıdır. Ayarlar `~/Library/Application Support/B-roll kesici` klasöründe tutulur. Kodu değiştirdikten sonra uygulamayı yeniden derlemen gerekir.

### Kullanım

1. Üstteki **Klasör seç** ile kliplerin kaydedileceği klasörü seç. Seçimin hatırlanır, yanında klasörün durumu yazar.
2. Soldaki listeden bir video aç.
3. İyi anın başında **Başlangıç**'a (`I`), sonunda **Bitiş**'e (`O`) bas. Sıradaki adım ekranda yazar.
4. Sağdan kategoriyi, alt kategoriyi ve istersen etiketleri seç.
5. **Kes ve kaydet**'e bas.

### Kısayollar

| Tuş | İşlev |
|---|---|
| `Space` | Oynat / durdur. Bir klibe tıkladıysan yalnızca o klip oynar ve sonunda durur. Zaman çizelgesinde boş bir yere tıklayınca ham videoya dönersin. |
| `J` `K` `L` | Yavaşlat ya da 5 sn geri git / durdur / hızlandır (en fazla 8×) |
| `←` `→` | 1 sn geri / ileri (`Shift` ile 5 sn) |
| `,` `.` | Bir kare geri / ileri |
| `I` / `O` | Başlangıç / bitiş. Başlangıç bir önceki anahtar kareye oturur, hiç ileri gitmez. |
| `Shift`+`I` / `O` | Seçili klibin başını / sonunu bulunduğun yere taşı |
| `P` | Seçili klibi baştan oynat |
| `↑` `↓` | Önceki / sonraki klip |
| `⌫` | Seçili klibi listeden sil |
| `Cmd`+`Shift`+`C` / `V` | Seçili klibin kategori ve etiketlerini kopyala / başka klibe yapıştır. Yapıştırınca o klipteki seçimlerin yerine geçer. |
| `Esc` | Yarım kalan işaretlemeyi iptal et |
| `+` `-` `0` | Zaman çizelgesini yakınlaştır / uzaklaştır / tamamını göster |
| `Cmd` + tekerlek | Zaman çizelgesini imlecin olduğu yere göre yakınlaştır / uzaklaştır (trackpad'de kıstırma da olur) |
| Tekerlek | Zaman çizelgesini sağa / sola kaydır |

## Kategorileri değiştirme

Kategoriler ve etiketler [`taxonomy.py`](taxonomy.py) dosyasındadır. Listeleri düzenleyip uygulamayı yeniden başlatman yeterli. Bir etiket grubunda birden fazla seçim yapılabilsin istersen gruba `"multi": True` ekle.

## Nasıl çalışıyor?

- **`server.py`:** Python standart kütüphanesiyle yazılmış küçük bir HTTP sunucusu. Videoyu parça parça gönderir, anahtar kareleri MP4'ün `stss`, `stts`, `ctts` ve `elst` tablolarından okur. Küçük kareleri ve kesimleri ffmpeg ile yapar.
- **`static/`:** HTML, CSS ve JavaScript ile yazılmış tek sayfalık arayüz. Derleme adımı yoktur.
- **`desktop/`:** Mac uygulaması. Küçük bir Swift programı sunucuyu başlatır ve arayüzü kendi penceresinde gösterir. Uygulama kapanınca, çökse bile, sunucu da kapanır; yazılmakta olan klip önce tamamlanır.
- **`data/`:** Tarayıcı sürümünde ayarlar ve işlenen videoların listesi burada tutulur, Git'e eklenmez. Klip listesi tarayıcıda saklandığı için sayfa yenilenince kaybolmaz.

Kesim için kullanılan komut kabaca şöyle:

```sh
ffmpeg -ss <başlangıç> -i kaynak.mp4 -t <süre> -map 0:v:0 -map 0:a:0? -c copy \
       -map_metadata 0 -write_tmcd 0 -avoid_negative_ts make_zero klip.mp4
```
