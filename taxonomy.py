"""Default B-roll categories and tags.

Edit freely. Category and sub-category names become folder names;
tag values become folder names or file-name parts, depending on the layout setting.
"""
from __future__ import annotations

import re
import unicodedata

CATEGORIES = [
    {"name": "Çalışma", "subs": ["Kod çalışması", "Ders çalışma", "Kampüs ve sınıf", "Masa ve setup"]},
    {"name": "Spor", "subs": ["Koşu", "Salon ve ağırlık", "Yarış", "Esneme ve ısınma"]},
    {"name": "Sosyal", "subs": ["Arkadaşlar", "Sohbet ve masa başı", "Kutlama", "Aile"]},
    {"name": "Yemek ve içecek", "subs": ["Kahve", "Yemek hazırlama", "Kafe ve restoran"]},
    {"name": "Şehir", "subs": ["Sokak ve yürüyüş", "Kalabalık", "Bina ve mimari", "Gece ışıkları"]},
    {"name": "Yolculuk", "subs": ["Araba, otobüs, tren", "Uçak ve havalimanı", "Yol manzarası"]},
    {"name": "Doğa", "subs": ["Deniz", "Gökyüzü ve gün batımı", "Park ve orman", "Yağmur ve hava"]},
    {"name": "Ev ve rutin", "subs": ["Sabah rutini", "Oda ve ev", "Hazırlanma", "Akşam"]},
    {"name": "Etkinlik", "subs": ["Konferans", "Topluluk etkinliği", "Sahne ve sunum"]},
    {"name": "Ben", "subs": ["Yürürken", "Düşünürken", "Arkadan ve uzaktan"]},
    {"name": "Nesne", "subs": ["Ekipman ve cihaz", "Detay ve ürün"]},
]

# Optional tag axes, in folder / file-name order.
AXES = [
    {"key": "mood", "label": "Atmosfer", "options": [
        "Sakin", "Odaklı", "Keyifli", "Eğlenceli", "Enerjik", "Heyecanlı", "Umutlu",
        "Nostaljik", "Hüzünlü", "Samimi", "Gizemli", "Gergin", "Rüya gibi"]},
    {"key": "shot", "label": "Çekim", "options": ["Geniş", "Orta", "Yakın", "Detay", "POV", "Selfie"]},
    {"key": "motion", "label": "Hareket", "options": ["Sabit", "Takip", "Dönerek", "Ağır çekim", "Timelapse"]},
    {"key": "light", "label": "Işık", "options": ["Gündüz", "Altın saat", "Gece", "İç mekân"]},
]

_TR = str.maketrans("çğıöşüÇĞİÖŞÜâîûÂÎÛ", "cgiosuCGIOSUaiuAIU")


def slug(text: str) -> str:
    """'Altın saat' -> 'altin-saat' (ASCII, safe in file names)."""
    text = unicodedata.normalize("NFKD", text.translate(_TR)).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-") or "x"


def folder_name(text: str) -> str:
    """Readable folder name; only characters that break paths are replaced."""
    return re.sub(r'[/\\:*?"<>|]+', "-", text).strip() or "x"
