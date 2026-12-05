# Keeper Tagging – Handball-Torhüter-App

Web-App zum Erfassen und Auswerten von Würfen auf den Torhüter.

## Funktionen
- **Spiele anlegen** mit Gegner, Datum und Halbzeitlänge
- **Live-Spielstand**: eigene Tore per Klick (+/−); getaggte Gegentore zählen automatisch, weitere Gegentore (z. B. wenn der andere Torhüter im Tor stand) per Klick. Halbzeit- und Endstand werden automatisch berechnet
- **Spielzeit** manuell starten/stoppen (Tippen auf die Zeit = Zeit korrigieren), Halbzeit wird automatisch zugeordnet
- **Wurfposition** auf dem Spielfeld (6-m-Raum, 9-m-Linie, 7-m-Marke) antippen – die Wurfart wird automatisch vorgeschlagen
- **Wurfart**: Rückraum, Außen, Kreis, 7-Meter
- **Tor in 9 Quadrate** unterteilt; Ergebnis per Knopf **Gehalten** (grün) oder **Tor** (rot)
- **Wurfprotokoll** mit Löschen, Rückgängig und Ergebnis-Umkehr
- **Statistik** pro Spiel und gesamt: Fangquote, Quote pro Wurfposition, Quote pro Quadrat (Heatmap + Tabelle), Halbzeiten, Wurfart × Torhöhe, Wurfkarte, Filter nach Wurfart, Druckansicht
- **Spielübersicht** als Tabelle mit allen Spielen und Quoten je Wurfposition
- **Gegner-Scouting** (eigener Tab): Gegner-Teams mit Kader anlegen, Würfe per Spieler-Knopf, Wurfposition, Wurfart (Rückraum, Außen, Kreis, Gegenstoß, 7-Meter), optionaler Wurfvariante und Torbereich erfassen – ohne Ergebnis. Daraus entstehen **Wurfbilder** pro Spieler oder Team, getrennt für Feldwürfe und **7-Meter**, plus Wurfkarte, Verteilung nach Wurfart/Variante und Kader-Übersicht mit Lieblingsecken
- Export als **CSV** (Excel) und **JSON-Backup**/Import
- Funktioniert offline (Service Worker) und kann auf Tablet/Handy zum Home-Bildschirm hinzugefügt werden

Alle Daten werden lokal im Browser (localStorage) gespeichert.

## Starten
Keine Abhängigkeiten. Lokal z. B. mit

```bash
python3 -m http.server 8000
```

und dann http://localhost:8000 öffnen – oder die Dateien auf GitHub Pages / einen beliebigen Webspace legen.
