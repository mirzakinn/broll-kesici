"""Default B-roll categories and tags.

Edit freely. Category and sub-category names become folder names;
optional tag values become parts of the file name.
"""
from __future__ import annotations

import re
import unicodedata

# A category answers one question: what is happening in the clip? Each clip has exactly one.
# Who is in it and where it was shot are tags. When the place itself is the subject,
# use "Mekân ve manzara".
CATEGORIES = [
    {"name": "Çalışma", "subs": ["Kod çalışması", "Ders çalışma", "Proje ve ekip çalışması"]},
    {"name": "Spor", "subs": ["Koşu", "Salon ve ağırlık", "Yarış", "Esneme ve ısınma"]},
    {"name": "Sosyal", "subs": ["Sohbet", "Buluşma ve gezme", "Oyun", "Kutlama"]},
    {"name": "Yemek ve içecek", "subs": ["Kahve", "Yemek hazırlama", "Yemek yeme"]},
    {"name": "Etkinlik", "subs": ["Konferans", "Topluluk etkinliği", "Sahne ve sunum"]},
    {"name": "Yolculuk", "subs": ["Yürüyüş", "Araba, otobüs, tren", "Uçak ve havalimanı", "Yol manzarası"]},
    {"name": "Günlük rutin", "subs": ["Sabah rutini", "Hazırlanma", "Dinlenme ve düşünme", "Akşam rutini"]},
    {"name": "Mekân ve manzara", "subs": [
        "Şehir ve sokak", "Bina ve mimari", "Kampüs", "Ev ve oda", "Deniz",
        "Gökyüzü ve gün batımı", "Park ve orman", "Yağmur ve hava"]},
    {"name": "Nesne", "subs": ["Masa ve ekipman", "Ürün ve eşya"]},
]

# Optional tag axes, in file-name order. "multi": True allows several values on one clip.
AXES = [
    {"key": "who", "label": "Kim", "multi": True, "options": ["Ben", "Arkadaşlar", "Aile", "Kalabalık"]},
    {"key": "place", "label": "Nerede", "options": [
        "Ev", "Kampüs", "Kütüphane", "Kafe ve restoran", "Spor salonu", "Sokak", "Doğa",
        "Araç içi", "Etkinlik alanı"]},
    {"key": "mood", "label": "Atmosfer", "options": [
        "Sakin", "Odaklı", "Keyifli", "Eğlenceli", "Enerjik", "Heyecanlı", "Umutlu",
        "Nostaljik", "Hüzünlü", "Samimi", "Gizemli", "Gergin", "Rüya gibi"]},
    # framing, then camera angle, then point of view and look; one clip can be wide, from behind and low
    {"key": "shot", "label": "Çekim", "multi": True, "options": [
        "Geniş", "Orta", "Yakın", "Detay",
        "Önden", "Arkadan", "Yandan", "Üstten", "Alttan", "Omuz üstü",
        "POV", "Selfie", "Arasından", "Yansıma", "Siluet"]},
    {"key": "motion", "label": "Hareket", "options": ["Sabit", "Takip", "Dönerek", "Ağır çekim", "Timelapse"]},
    {"key": "light", "label": "Işık", "options": ["Gündüz", "Altın saat", "Gece", "Yapay ışık"]},
]

_TR = str.maketrans("çğıöşüÇĞİÖŞÜâîûÂÎÛ", "cgiosuCGIOSUaiuAIU")


def slug(text: str) -> str:
    """'Altın saat' -> 'altin-saat' (ASCII, safe in file names)."""
    text = unicodedata.normalize("NFKD", text.translate(_TR)).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-") or "x"


def folder_name(text: str) -> str:
    """Readable folder name; only characters that break paths are replaced."""
    return re.sub(r'[/\\:*?"<>|]+', "-", text).strip() or "x"
