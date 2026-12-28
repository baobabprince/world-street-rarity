"""Unit and data-integrity tests for World Street Rarity."""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

from build_data import clean_city_display_name  # noqa: E402
from enrich_road_width import ISO2_TO_MS_CODES, audit_rural_wide_outliers  # noqa: E402
from enrich_themes_wikidata import (  # noqa: E402
    _classify_linked_entity,
    _extract_clean_street_queries,
    pick_best_entity_for_street,
)
from enrich_wikidata import (  # noqa: E402
    ADMIN_REFORM_P31,
    _clean_city_name_candidates,
    _is_merger_entity,
    _parse_wikidata_year,
    _resolve_best_founded_year,
)
from normalize import (  # noqa: E402
    build_multilingual_equiv_map,
    load_lang_rules,
    normalize_street,
    normalize_street_with_tags,
    resolve_country_lang_tags,
)


def test_italian_normalization():
    k, _, num = normalize_street("Via Giuseppe Garibaldi", ["it"])
    assert k == "giuseppe garibaldi" and not num
    k, _, _ = normalize_street("Piazza della Repubblica", ["it"])
    assert k == "repubblica"
    k, _, _ = normalize_street("Corso Vittorio Emanuele II", ["it"])
    assert k == "vittorio emanuele ii"
    # Historical date must be preserved (NOT treated as numbered street)
    k, _, num = normalize_street("Via 20 Settembre", ["it"])
    assert k == "20 settembre" and not num
    # Highway route code dropped
    k, _, num = normalize_street("SS16", ["it"])
    assert k == "" and not num


def test_french_normalization():
    k, _, _ = normalize_street("Rue de l'Église", ["fr"])
    assert k == "eglise"
    k, _, _ = normalize_street("Avenue Victor Hugo", ["fr"])
    assert k == "victor hugo"
    k, _, _ = normalize_street("Boulevard de la République", ["fr"])
    assert k == "republique"
    k, _, num = normalize_street("Rue du 14 Juillet", ["fr"])
    assert k == "14 juillet" and not num


def test_german_normalization():
    k, _, _ = normalize_street("Goethestraße", ["de"])
    assert k == "goethe"
    k, _, _ = normalize_street("Bahnhofsplatz", ["de"])
    assert k == "bahnhof"
    k, _, _ = normalize_street("Berliner Straße", ["de"])
    assert k == "berliner"
    k, _, _ = normalize_street("Hauptstraße", ["de"])
    assert k == "haupt"


def test_spanish_and_regional_normalization():
    k, _, _ = normalize_street("Calle de Alcalá", ["es", "ca", "eu", "gl"])
    assert k == "alcala"
    k, _, _ = normalize_street("Carrer de Balmes", ["es", "ca", "eu", "gl"])
    assert k == "balmes"
    k, _, _ = normalize_street("Avenida de la Constitución", ["es", "ca", "eu", "gl"])
    assert k == "constitucion"
    k, _, num = normalize_street("Calle 10", ["es", "ca", "eu", "gl"])
    assert k == "" and num is True


def test_polish_normalization():
    k, _, _ = normalize_street("ul. Marszałkowska", ["pl"])
    assert k == "marszalkowska"
    k, _, _ = normalize_street("Aleja Niepodległości", ["pl"])
    assert k == "niepodleglosci"
    k, _, num = normalize_street("ul. 3 Maja", ["pl"])
    assert k == "3 maja" and not num


def test_hebrew_normalization():
    k, _, _ = normalize_street("משעול הרקפת", ["he", "ar"])
    assert k == "הרקפת"
    k, _, _ = normalize_street("רחוב הרצל", ["he", "ar"])
    assert k == "הרצל"
    k, _, num = normalize_street("רחוב 200", ["he", "ar"])
    assert k == "" and num is True


def test_balkan_cyrillic_and_latin_normalization():
    k_cyr, _, _ = normalize_street("Улица Кнеза Михаила", ["sr"])
    k_lat, _, _ = normalize_street("Ulica Kneza Mihaila", ["sr"])
    assert k_cyr == "kneza mihaila" and k_lat == "kneza mihaila"
    k_dj1, _, _ = normalize_street("Ђуре Јакшића", ["sr"])
    k_dj2, _, _ = normalize_street("Đure Jakšića", ["sr"])
    assert k_dj1 == "djure jaksica" and k_dj2 == "djure jaksica"
    k_suf, _, _ = normalize_street("Balkanska ulica", ["sr"])
    assert k_suf == "balkanska"
    k_mk, _, _ = normalize_street("Булевар Партизански Одреди", ["mk", "sr"])
    assert k_mk == "partizanski odredi"


def test_english_new_york_normalization():
    # Manhattan numbered grid streets & avenues
    k, _, num = normalize_street("West 42nd Street", ["en"])
    assert k == "" and num is True
    k, _, num = normalize_street("East 14th Street", ["en"])
    assert k == "" and num is True
    k, _, num = normalize_street("5th Avenue", ["en"])
    assert k == "" and num is True
    # Named streets & directional merging
    k, _, num = normalize_street("Broadway", ["en"])
    assert k == "broadway" and not num
    k, _, _ = normalize_street("Lexington Avenue", ["en"])
    assert k == "lexington"
    k1, _, _ = normalize_street("East Houston Street", ["en"])
    k2, _, _ = normalize_street("West Houston Street", ["en"])
    assert k1 == "houston" and k2 == "houston"
    k, _, _ = normalize_street("West Street", ["en"])
    assert k == "west"
    k, _, _ = normalize_street("West End Avenue", ["en"])
    assert k == "west end"
    # US highway route codes dropped
    k, _, num = normalize_street("NY 17", ["en"])
    assert k == "" and not num
    k, _, num = normalize_street("US Route 9", ["en"])
    assert k == "" and not num


def test_pan_european_normalization():
    # Dutch fused suffixes
    k, _, _ = normalize_street("Kerkstraat", ["nl"])
    assert k == "kerk"
    k, _, _ = normalize_street("Dorpsstraat", ["nl"])
    assert k == "dorp"
    # Swedish / Norwegian / Danish / Finnish fused suffixes
    k, _, _ = normalize_street("Storgatan", ["sv"])
    assert k == "stor"
    k, _, _ = normalize_street("Kyrkogatan", ["sv"])
    assert k == "kyrko"
    k, _, _ = normalize_street("Storgata", ["no"])
    assert k == "stor"
    k, _, _ = normalize_street("Hovedgaden", ["da"])
    assert k == "hovedgaden" or k == "hoved"
    k, _, _ = normalize_street("Mannerheimintie", ["fi"])
    assert k == "mannerheimin"
    # Portuguese, Romanian, Hungarian, Czech, Lithuanian
    k, _, _ = normalize_street("Rua da Liberdade", ["pt"])
    assert k == "liberdade"
    k, _, _ = normalize_street("Strada Mihai Eminescu", ["ro"])
    assert k == "mihai eminescu"
    k, _, _ = normalize_street("Kossuth Lajos utca", ["hu"])
    assert k == "kossuth lajos"
    k, _, _ = normalize_street("Gedimino prospektas", ["lt"])
    assert k == "gedimino"
    # Greek transliteration & prefix stripping
    k, _, _ = normalize_street("Λεωφόρος Κηφισίας", ["el"])
    assert k == "kifisias"
    # Ukrainian Cyrillic transliteration & prefix stripping
    k, _, _ = normalize_street("вулиця Тараса Шевченка", ["uk"])
    assert k == "tarasa sevce" or k == "tarasa sevcenka"
    # Albanian & Maltese
    k, _, _ = normalize_street("Rruga e Kavajës", ["sq"])
    assert k == "kavajes"
    k, _, _ = normalize_street("Triq il-Kbira", ["mt"])
    assert k == "kbira"


def test_bilingual_normalization():
    # Belgium (nl, fr, de): prefers first configured language (nl) and resolves shared affixes
    k, d, _ = normalize_street("Rue de l'Abbaye - Abdijstraat", ["nl", "fr", "de"])
    assert k == "abdij" and d == "Abdijstraat"
    k, _, _ = normalize_street("Avenue de l'Atomium - Atomiumlaan", ["nl", "fr", "de"])
    assert k == "atomium"
    k, _, _ = normalize_street("Rue Neuve - Nieuwstraat", ["nl", "fr", "de"])
    assert k == "nieuw"
    k, _, _ = normalize_street("Boulevard du Midi - Zuidlaan", ["nl", "fr", "de"])
    assert k == "zuid"
    k, _, _ = normalize_street("Boulevard Anspach - Anspachlaan", ["nl", "fr", "de"])
    assert k == "anspach"
    k, _, _ = normalize_street("Chaussée de Charleroi - Charleroisesteenweg", ["nl", "fr", "de"])
    assert k == "charleroise"

    # Italy (it, de) + Aosta fallback (other:fr) + highway/non-bilingual guards
    k, _, _ = normalize_street("Carduccistraße - Via Carducci", ["it", "de"])
    assert k == "carducci"
    k, _, _ = normalize_street("Brennerstraße - Via Brennero", ["it", "de"])
    assert k == "brennero"
    k, _, _ = normalize_street("Burgfrieden - Via Castelliere", ["it", "de"])
    assert k == "castelliere"
    k, _, _ = normalize_street("Piazza Porta Prætoria / Place de la Porte Prétorienne", ["it", "de"])
    assert k == "porta praetoria"
    k, _, _ = normalize_street("Strada Comunale n.29 - Santo Scalone", ["it", "de"])
    assert k == "n 29 santo scalone"
    k, _, _ = normalize_street("Via Capitano Antonino Rizzo / Strada Statale 113", ["it", "de"])
    assert k == "antonino rizzo"

    # Switzerland (de, fr, it)
    k, _, _ = normalize_street("Chemin des Alouettes / Lerchenweg", ["de", "fr", "it"])
    assert k == "lerchen"
    k, _, _ = normalize_street("Rue des Alpes / Alpenstrasse", ["de", "fr", "it"])
    assert k == "alpen"

    # Germany Sorbian bilingual (de)
    k, _, _ = normalize_street("Karl-Liebknecht-Straße - Karla Liebknechtowa", ["de"])
    assert k == "karl liebknecht"
    k, _, _ = normalize_street("Czornebohstraße - Čornobóska", ["de"])
    assert k == "czorneboh"

    # Spain (es, ca, eu, gl) + intercity road guard
    k, _, _ = normalize_street("Calle de Chalamera / Carrer de Xalamera", ["es", "ca", "eu", "gl"])
    assert k == "chalamera"
    k, _, _ = normalize_street("Elía / Elia", ["es", "ca", "eu", "gl"])
    assert k == "elia"
    k, _, _ = normalize_street("Carretera València - Torrent", ["es", "ca", "eu", "gl"])
    assert k == "valencia torrent"

    # Slovenia (sl) + neighbor Italian + intercity road guard
    k, _, _ = normalize_street("Morova ulica - Via Mario Moro", ["sl"])
    assert k == "morova"
    k, _, _ = normalize_street("Kačja ulica / Calle della Bissa", ["sl"])
    assert k == "kacja"
    k, _, _ = normalize_street("Gorjuša - Žeje", ["sl"])
    assert k == "gorjusa zeje"

    # Israel (he, ar) cross-script + order independence + non-bilingual guard
    k, _, _ = normalize_street("רחוב הרצל - Herzl Street", ["he", "ar"])
    assert k == "הרצל"
    k, _, _ = normalize_street("הכרמל / الكرمل", ["he", "ar"])
    assert k == "הכרמל"
    k, _, _ = normalize_street("الكرمل / הכרמל", ["he", "ar"])
    assert k == "הכרמל"
    k, _, _ = normalize_street("כיכר ברק - חטיבה 188", ["he", "ar"])
    assert k == "ברק חטיבה 188"

    # Greece, Serbia, Spain-route, France guards & same_core
    k, _, _ = normalize_street("Εθνική Οδός Χανίων - Αεροδρομίου", ["el"])
    assert k == "chanion aerodromioy"
    k, _, _ = normalize_street("Κλεισούρα - Βλάστη", ["el"])
    assert k == "kleisoyra vlasti"
    k, _, _ = normalize_street("Antiga Carretera de Vilanova i la Geltrú a Igualada - C-15z", ["es", "ca", "eu", "gl"])
    assert k == "antiga carretera de vilanova i la geltru a igualada c 15z"
    k, _, _ = normalize_street("Мирослава Антића - Мике", ["sr"])
    assert k == "miroslava antica mike"
    k, _, _ = normalize_street("Cité d'Arenberg - Allée B", ["fr"])
    assert k == "arenberg allee b"
    k, _, _ = normalize_street("Rue de Sévigné - Avenue de Sévigné", ["fr"])
    assert k == "sevigne"


def test_title_cleaning_and_guards():
    # Hebrew
    assert normalize_street("רחוב הרב הרצוג", ["he", "ar"])[0] == "הרצוג"
    assert normalize_street("רחוב הנשיא ויצמן", ["he", "ar"])[0] == "ויצמן"
    assert normalize_street('רחוב ד"ר משה סנה', ["he", "ar"])[0] == "משה סנה"
    assert normalize_street("רחוב פרופ' אהרון צ'חנובר", ["he", "ar"])[0] == "אהרון צ'חנובר"
    assert normalize_street("רחוב אלוף הרב גורן", ["he", "ar"])[0] == "גורן"
    assert normalize_street("רחוב רבי יהודה הנשיא", ["he", "ar"])[0] == "יהודה הנשיא"
    assert normalize_street("רחוב הנשיא", ["he", "ar"])[0] == "הנשיא"
    assert normalize_street("רחוב רבי עקיבא", ["he", "ar"])[0] == "רבי עקיבא"
    assert normalize_street("רחוב המלך דוד", ["he", "ar"])[0] == "המלך דוד"

    # Italian
    assert normalize_street("Via Generale Carlo Alberto dalla Chiesa", ["it", "de"])[0] == "carlo alberto dalla chiesa"
    assert normalize_street("Via Papa Giovanni XXIII", ["it", "de"])[0] == "giovanni xxiii"
    assert normalize_street("Via Don Luigi Sturzo", ["it", "de"])[0] == "luigi sturzo"
    assert normalize_street("Via Avvocato Giovanni Agnelli", ["it", "de"])[0] == "giovanni agnelli"
    assert normalize_street("Via Don Bosco", ["it", "de"])[0] == "don bosco"
    assert normalize_street("Via Conte Verde", ["it", "de"])[0] == "conte verde"
    assert normalize_street("Via Padre Pio", ["it", "de"])[0] == "padre pio"

    # French
    assert normalize_street("Rue du Docteur Roux", ["fr"])[0] == "roux"
    assert normalize_street("Avenue du Maréchal Foch", ["fr"])[0] == "foch"
    assert normalize_street("Avenue du Général Charles de Gaulle", ["fr"])[0] == "charles de gaulle"
    assert normalize_street("Rue du Général de Gaulle", ["fr"])[0] == "de gaulle"
    assert normalize_street("Rue du Président Salvador Allende", ["fr"])[0] == "salvador allende"
    assert normalize_street("Rue du Général Moulin", ["fr"])[0] == "general moulin"
    assert normalize_street("Rue de l'Abbé Pierre", ["fr"])[0] == "abbe pierre"
    assert normalize_street("Rue Saint-Martin", ["fr"])[0] == "saint martin"

    # German
    assert normalize_street("Dr.-Robert-Koch-Straße", ["de"])[0] == "robert koch"
    assert normalize_street("Dr.-Martin-Luther-Straße", ["de"])[0] == "martin luther"
    assert normalize_street("Freiherr-vom-Stein-Straße", ["de"])[0] == "vom stein"
    assert normalize_street("Dr.-Lange-Straße", ["de"])[0] == "dr lange"
    assert normalize_street("Bürgermeister-Haupt-Straße", ["de"])[0] == "burgermeister haupt"
    assert normalize_street("Kaiser-Wilhelm-Straße", ["de"])[0] == "kaiser wilhelm"

    # Spanish
    assert normalize_street("Calle del Doctor Fleming", ["es", "ca", "eu", "gl"])[0] == "fleming"
    assert normalize_street("Calle del Pintor Velázquez", ["es", "ca", "eu", "gl"])[0] == "velazquez"
    assert normalize_street("Calle de Don Miguel de Cervantes", ["es", "ca", "eu", "gl"])[0] == "miguel de cervantes"
    assert normalize_street("Avenida del Presidente Adolfo Suárez", ["es", "ca", "eu", "gl"])[0] == "adolfo suarez"
    assert normalize_street("Calle del Maestro Luna", ["es", "ca", "eu", "gl"])[0] == "maestro luna"
    assert normalize_street("Calle de Doña Sol", ["es", "ca", "eu", "gl"])[0] == "dona sol"
    assert normalize_street("Calle del Cardenal Cervantes", ["es", "ca", "eu", "gl"])[0] == "cardenal cervantes"
    assert normalize_street("Calle Mayor", ["es", "ca", "eu", "gl"])[0] == "mayor"

    # Polish
    assert normalize_street("ul. Generała Tadeusza Kościuszki", ["pl"])[0] == "tadeusza kosciuszki"
    assert normalize_street("ul. Księdza Kardynała Stefana Wyszyńskiego", ["pl"])[0] == "stefana wyszynskiego"
    assert normalize_street("ul. im. Marszałka Józefa Piłsudskiego", ["pl"])[0] == "jozefa pilsudskiego"
    assert normalize_street("ul. Świętego Floriana", ["pl"])[0] == "swietego floriana"
    assert normalize_street("ul. Królowej Jadwigi", ["pl"])[0] == "krolowej jadwigi"

    # English, Serbian, Dutch, Portuguese, Ukrainian
    assert normalize_street("Dr. Martin Luther King Jr. Boulevard", ["en"])[0] == "martin luther king jr"
    assert normalize_street("King Edward Street", ["en"])[0] == "king edward"
    assert normalize_street("Lady Park Road", ["en"])[0] == "lady park"
    assert normalize_street("Doctor Hill Road", ["en"])[0] == "doctor hill"
    assert normalize_street("Ulica Kneza Miloša Obrenovića", ["sr"])[0] == "milosa obrenovica"
    assert normalize_street("Ulica Kneza Mihaila", ["sr"])[0] == "kneza mihaila"
    assert normalize_street("Professor Lorentzstraat", ["nl"])[0] == "lorentz"
    assert normalize_street("Doctor Aletta Jacobsstraat", ["nl"])[0] == "aletta jacobs"
    assert normalize_street("Doctor Bosstraat", ["nl"])[0] == "doctor bos"
    assert normalize_street("Rua Doutor Francisco Sá Carneiro", ["pt"])[0] == "francisco sa carneiro"
    assert normalize_street("Rua Padre Cruz", ["pt"])[0] == "padre cruz"
    assert normalize_street("вулиця Академіка Корольова", ["uk"])[0] == "korolova"


def test_russian_normalization():
    # Road-type suffixes & prefixes
    assert normalize_street("Тверская улица", ["ru"])[0] == "tverskaja"
    assert normalize_street("Невский проспект", ["ru"])[0] == "nevskij"
    assert normalize_street("Сосинский проезд", ["ru"])[0] == "sosinskij"
    assert normalize_street("улица Якушева", ["ru"])[0] == "jakuseva"
    assert normalize_street("Красная площадь", ["ru"])[0] == "krasnaja"
    assert normalize_street("Кутузовский проспект", ["ru"])[0] == "kutuzovskij"
    assert normalize_street("Варшавское шоссе", ["ru"])[0] == "varsavskoe"
    assert normalize_street("Котельническая набережная", ["ru"])[0] == "kotelniceskaja"
    assert normalize_street("Сиреневая аллея", ["ru"])[0] == "sirenevaja"

    # Titles & multi-token guards
    assert normalize_street("улица Академика Королёва", ["ru"])[0] == "koroleva"
    assert normalize_street("проспект Маршала Жукова", ["ru"])[0] == "marsala zukova"
    assert normalize_street("улица Маршала Георгия Жукова", ["ru"])[0] == "georgija zukova"
    assert normalize_street("улица имени Ленина", ["ru"])[0] == "lenina"

    # Numbered ordinal streets vs historical/named ordinals
    assert normalize_street("1-я линия", ["ru"]) == ("", "1-я линия", True)
    assert normalize_street("2-й проезд", ["ru"]) == ("", "2-й проезд", True)
    assert normalize_street("2-я Дубровская улица", ["ru"]) == ("2 ja dubrovskaja", "2-я Дубровская улица", False)
    assert normalize_street("улица 3 Интернационала", ["ru"]) == ("3 internacionala", "улица 3 Интернационала", False)
    assert normalize_street("улица 50 лет ВЛКСМ", ["ru"]) == ("50 let vlksm", "улица 50 лет ВЛКСМ", False)


def test_brazilian_portuguese_normalization():
    langs = ["pt", "pt_br"]

    # Road prefixes & connectors
    assert normalize_street("Rua das Flores", langs)[0] == "flores"
    assert normalize_street("Passagem Santa Maria", langs)[0] == "santa maria"
    assert normalize_street("Viela do Sol", langs)[0] == "sol"
    assert normalize_street("Ladeira da Barra", langs)[0] == "barra"
    assert normalize_street("Marginal Tietê", langs)[0] == "tiete"
    assert normalize_street("Avenida Marginal", langs)[0] == "marginal"
    assert normalize_street("Rua Vila Nova", langs)[0] == "vila nova"

    # Titles & hereditary title guards
    assert normalize_street("Rua Desembargador Westphalen", langs)[0] == "westphalen"
    assert normalize_street("Rua Professora Maria José", langs)[0] == "maria jose"
    assert normalize_street("Avenida Deputado José Lages", langs)[0] == "jose lages"
    assert normalize_street("Rua Frei Luís de Sousa", langs)[0] == "luis de sousa"
    assert normalize_street("Rua Frei Caneca", langs)[0] == "frei caneca"
    assert normalize_street("Avenida Barão do Rio Branco", langs)[0] == "barao do rio branco"
    assert normalize_street("Avenida Duque de Caxias", langs)[0] == "duque de caxias"

    # Northeast Brazil ordinal alleys & nested prefixes
    assert normalize_street("1ª Travessa Vitória", langs)[0] == "vitoria"
    assert normalize_street("2ª Travessa Vitória", langs)[0] == "vitoria"
    assert normalize_street("Primeira Travessa Carlos Gomes", langs)[0] == "carlos gomes"
    assert normalize_street("Segunda Travessa da Rua João Paulo II", langs)[0] == "joao paulo ii"

    # Numbered / ordinal streets & Brasília grid codes vs historical dates
    assert normalize_street("1ª Avenida", langs) == ("", "1ª Avenida", True)
    assert normalize_street("Primeira Avenida", langs) == ("", "Primeira Avenida", True)
    assert normalize_street("Quadra 1505", langs) == ("", "Quadra 1505", True)
    assert normalize_street("SQSW 105", langs) == ("", "SQSW 105", True)
    assert normalize_street("SQSW 104/103", langs) == ("", "SQSW 104/103", True)
    assert normalize_street("SHIS QI 15", langs) == ("", "SHIS QI 15", True)
    assert normalize_street("QNM 18", langs) == ("", "QNM 18", True)
    assert normalize_street("Acesso SQSW 504", langs) == ("", "Acesso SQSW 504", True)

    assert normalize_street("Rua 15 de Novembro", langs) == ("15 de novembro", "Rua 15 de Novembro", False)
    assert normalize_street("Avenida 7 de Setembro", langs) == ("7 de setembro", "Avenida 7 de Setembro", False)
    assert normalize_street("Rua Primeiro de Maio", langs) == ("primeiro de maio", "Rua Primeiro de Maio", False)
    assert normalize_street("Avenida das Jaqueiras", langs) == ("jaqueiras", "Avenida das Jaqueiras", False)

    # Brazilian highway codes & placeholder noise dropped, named "Projetada ..." kept
    for noise in (
        "BR-101", "MG-050", "SP-270", "DF-001", "Rodovia BR-116",
        "Rua Projetada", "Rua Projetada 2", "Rua Projetada Seis", "Rua Sem Nome", "S/N",
    ):
        assert normalize_street(noise, langs) == ("", "", False), noise
    assert normalize_street("Rua Projetada Santo Antônio", langs) == (
        "projetada santo antonio",
        "Rua Projetada Santo Antônio",
        False,
    )


def test_latam_spanish_normalization():
    langs = ["es", "es_latam"]

    # South American prefixes & connectors
    assert normalize_street("Jirón de la Unión", langs)[0] == "union"
    assert normalize_street("Jr. Cusco", langs)[0] == "cusco"
    assert normalize_street("Malecón de la Reserva", langs)[0] == "reserva"
    assert normalize_street("Prolongación Avenida Javier Prado", langs)[0] == "javier prado"
    assert normalize_street("Diagonal 74", langs) == ("", "Diagonal 74", True)
    assert normalize_street("Pasaje Libertad", langs)[0] == "libertad"
    assert normalize_street("Avenida Costanera", langs)[0] == "costanera"

    # Titles & military/honorific guards
    assert normalize_street("Avenida General José de San Martín", langs)[0] == "jose de san martin"
    assert normalize_street("Calle General Paz", langs)[0] == "general paz"
    assert normalize_street("Avenida Libertador Bernardo O'Higgins", langs)[0] == "bernardo o'higgins"
    assert normalize_street("Avenida Libertador", langs)[0] == "libertador"
    assert normalize_street("Calle Ingeniero Luis Huergo", langs)[0] == "luis huergo"

    # Colombian / La Plata / LatAm numbered grids vs historical dates
    for num_st in (
        "Calle 10", "Carrera 7", "Diagonal 23", "Transversal 12",
        "Calle 10 Sur", "Carrera 15A", "Calle 12 Bis", "Calle 50 Bis A",
        "1ra Avenida", "Segunda Calle", "2 Poniente", "6ta. Proyectada",
        "Calle 17 Metros", "Calle 45 NO",
    ):
        k, _, is_num = normalize_street(num_st, langs)
        assert k == "" and is_num is True, num_st

    assert normalize_street("Continuación España", langs)[0] == "espana"
    assert normalize_street("Rivadavia bis", langs)[0] == "rivadavia"

    assert normalize_street("Avenida 9 de Julio", langs) == ("9 de julio", "Avenida 9 de Julio", False)
    assert normalize_street("Calle 25 de Mayo", langs) == ("25 de mayo", "Calle 25 de Mayo", False)
    assert normalize_street("Avenida 28 de Julio", langs) == ("28 de julio", "Avenida 28 de Julio", False)
    assert normalize_street("Calle Primera Junta", langs) == ("primera junta", "Calle Primera Junta", False)

    # South American highway codes & placeholder noise dropped
    for noise in (
        "RN 9", "RP 11", "Ruta Nacional 40", "Ruta 5 Sur", "PE-1N", "PY02", "CH-57",
        "Calle Sin Nombre", "S/N", "Calle Proyectada", "Calle Proyectada 2",
    ):
        assert normalize_street(noise, langs) == ("", "", False), noise


def test_us_english_normalization():
    langs = ["en", "en_us"]
    assert normalize_street("Auburn Cove", langs)[0] == "auburn"
    assert normalize_street("Norvista Cove Southeast", langs)[0] == "norvista"
    assert normalize_street("Oak Hollow", langs)[0] == "oak"
    assert normalize_street("Via Margarita", langs)[0] == "margarita"
    assert normalize_street("Via Los Robles Street", langs)[0] == "los robles"
    assert normalize_street("Calle del Pajarito", langs)[0] == "pajarito"
    assert normalize_street("De Kalb Avenue", langs)[0] == "de kalb"
    assert normalize_street("Buena Vista Boulevard", langs)[0] == "buena vista"
    assert normalize_street("1450 South", langs) == ("", "1450 South", True)
    assert normalize_street("NW 23rd Avenue", langs) == ("", "NW 23rd Avenue", True)
    for hwy in ("FM 1960", "SH 121", "TX 71", "State Road 7"):
        assert normalize_street(hwy, langs) == ("", "", False), hwy


def test_north_central_america_caribbean_normalization():
    # Canada (bilingual EN/FR + Dominion grid + Quebec ordinal streets)
    assert normalize_street("Croissant Pease", ["en", "fr"])[0] == "pease"
    assert normalize_street("Gliderway Private", ["en", "fr"])[0] == "gliderway"
    assert normalize_street("16e Rue", ["en", "fr"]) == ("", "16e Rue", True)
    assert normalize_street("9e Rue Sud", ["en", "fr"]) == ("", "9e Rue Sud", True)
    assert normalize_street("Range Road 224", ["en", "fr"])[2] is True
    # Mexico, Central America, Dominican Republic & Puerto Rico (LatAm ES)
    es_latam = ["es", "es_latam"]
    assert normalize_street("Privada Independencia", es_latam)[0] == "independencia"
    assert normalize_street("Cerrada Orión", es_latam)[0] == "orion"
    assert normalize_street("Andador San Luis Potosí", es_latam)[0] == "san luis potosi"
    assert normalize_street("Avenida Campo Real Poniente", es_latam)[0] == "campo real"
    assert normalize_street("Respaldo 27 de Febrero", es_latam)[0] == "27 de febrero"
    for grid in ("4a Calle Oriente", "3a Calle NO", "36a Avenida S.O.", "10a Avenida B", "2a Calle Zona 1"):
        assert normalize_street(grid, es_latam)[2] is True, grid
    for hwy in ("PR-102", "Calle Kilómetro 6.8", "CA-1 Oriente"):
        assert normalize_street(hwy, es_latam) == ("", "", False), hwy
    # Anglo Caribbean & Haiti
    assert normalize_street("Pedro Close", ["en"])[0] == "pedro"
    assert normalize_street("Route Nationale # 5", ["fr"]) == ("", "", False)

    # Spanish feminine/masculine ordinals (Cuba/LatAm) & historical date guard
    for ord_st in ("Calle 1ra", "Avenida 5ta", "2da Sur", "10ma Este", "Calle 8va", "Calle 1ra A", "9na Sur Este"):
        k, _, is_num = normalize_street(ord_st, es_latam)
        assert k == "" and is_num is True, ord_st
    assert normalize_street("Calle 1ro de Mayo", es_latam) == ("1ro de mayo", "Calle 1ro de Mayo", False)

    # Western Canada (Calgary) address-prefixed street names + English/Utah/India guards
    assert normalize_street("100 Canova Place SW", ["en", "fr"])[0] == "canova"
    assert normalize_street("200 Wood Valley Bay SW", ["en", "fr"])[0] == "wood valley bay"
    assert normalize_street("1000 Country Hills Circle NW", ["en", "fr"])[0] == "country hills"
    assert normalize_street("100 Martha's Manor NE", ["en", "fr"])[0] == "martha's manor"
    assert normalize_street("200 West Creek Mews", ["en", "fr"])[0] == "west creek"
    assert normalize_street("100 St. Moritz Place SW", ["en", "fr"])[0] == "moritz"
    assert normalize_street("100 Canova Place SW", ["en"])[0] == "canova"
    assert normalize_street("100 North Street", ["en", "fr"]) == ("", "100 North Street", True)
    assert normalize_street("1450 South", ["en", "en_us"]) == ("", "1450 South", True)
    assert normalize_street("100 St NW", ["en", "fr"]) == ("", "100 St NW", True)
    assert normalize_street("100 Feet Road", ["en", "en_in"])[0] == "100 feet"
    assert normalize_street("1000 Islands Parkway", ["en", "fr"])[0] == "1000 islands"
    assert normalize_street("1000 Oaks Boulevard", ["en", "en_us"])[0] == "1000 oaks"

    # Mexican & LatAm county display name cleanup
    assert clean_city_display_name("Tijuana Municipality", {"code": "MX", "languages": ["es", "es_latam"]}) == "Tijuana"
    assert clean_city_display_name("Managua Municipality", {"code": "NI", "languages": ["es", "es_latam"], "area_mode": "county_spatial"}) == "Managua"
    assert clean_city_display_name("O.R. Tambo District Municipality", {"code": "ZA", "languages": ["en"], "area_mode": "county_spatial"}) == "O.R. Tambo District Municipality"


def test_belgium_affixes_and_guards():
    langs = ["nl", "fr", "de"]
    # Dutch new fused suffixes & linking-s
    assert normalize_street("Strijderssquare", langs)[0] == "strijders"
    assert normalize_street("Strijdersgang", langs)[0] == "strijders"
    assert normalize_street("Berkenerf", langs)[0] == "berken"
    assert normalize_street("Mezengaarde", langs)[0] == "mezen"
    assert normalize_street("Abdijkaai", langs)[0] == "abdij"
    assert normalize_street("Vrijheidsrotonde", langs)[0] == "vrijheid"
    assert normalize_street("Vrijheidslaan", langs)[0] == "vrijheid"
    assert normalize_street("Nijverheidsstraat", langs)[0] == "nijverheid"
    assert normalize_street("Postkantoordoorgang", langs)[0] == "postkantoor"
    assert normalize_street("Boswegel", langs)[0] == "bos"
    assert normalize_street("Koningsgalerij", langs)[0] == "koning"
    assert normalize_street("Baron Albert d'Huartlaan", langs)[0] == "albert d'huart"

    # French / German additions
    assert normalize_street("Rangée Pollet", langs)[0] == "pollet"
    assert normalize_street("Siedlung Europa", langs)[0] == "europa"
    assert normalize_street("Freiheitsavenue", langs)[0] == "freiheit"

    # Over-stripping guards
    assert normalize_street("Bakboord", langs)[0] == "bakboord"
    assert normalize_street("Boomgaardstraat", langs)[0] == "boomgaard"
    assert normalize_street("Begijnhof", langs)[0] == "begijnhof"
    assert normalize_street("Kerkhofstraat", langs)[0] == "kerkhof"
    assert normalize_street("Rue de la Rotonde", langs)[0] == "rotonde"
    assert normalize_street("Rue Monpassage", langs)[0] == "monpassage"


def test_turkish_normalization():
    langs = ["tr"]
    assert normalize_street("İstiklal Caddesi", langs) == ("istiklal", "İstiklal Caddesi", False)
    assert normalize_street("Atatürk Bulvarı", langs) == ("ataturk", "Atatürk Bulvarı", False)
    assert normalize_street("1042/1. Sokak", langs) == ("", "1042/1. Sokak", True)
    assert normalize_street("25 No'lu Sokak", langs) == ("", "25 No'lu Sokak", True)
    assert normalize_street("G-667 Sokağı", langs) == ("", "G-667 Sokağı", True)
    assert normalize_street("100. Yıl Bulvarı", langs) == ("100 yil", "100. Yıl Bulvarı", False)
    assert normalize_street("O-4", langs) == ("", "", False)
    assert normalize_street("İsimsiz Sokak", langs) == ("", "", False)


def test_arabic_and_african_normalization():
    assert normalize_street("شارع التحرير", ["ar"]) == ("التحرير", "شارع التحرير", False)
    assert normalize_street("طريق الجمهورية ٢٣", ["ar"]) == ("الجمهوريه 23", "طريق الجمهورية ٢٣", False)
    assert normalize_street("Rue Mohamed V شارع محمد الخامس", ["fr", "ar"]) == ("mohamed v", "Rue Mohamed V", False)
    assert normalize_street("Zankat Ahmed Rami", ["fr", "ar"]) == ("ahmed rami", "Zankat Ahmed Rami", False)
    assert normalize_street("Abrid n Ait Arif", ["fr", "ar"]) == ("ait arif", "Abrid n Ait Arif", False)
    assert normalize_street("Rue HLM-13", ["fr"]) == ("", "Rue HLM-13", True)
    assert normalize_street("Rue 5.940", ["fr"]) == ("", "Rue 5.940", True)
    assert normalize_street("Rue DF-08", ["fr"]) == ("", "Rue DF-08", True)
    assert normalize_street("Rua 5.045", ["pt"]) == ("", "Rua 5.045", True)
    assert normalize_street("BL_03_534 Street", ["en", "am"]) == ("", "BL_03_534 Street", True)
    assert normalize_street("Gulele_08_1745 St", ["en", "am"]) == ("", "Gulele_08_1745 St", True)
    assert normalize_street("ኃይለ ሥላሴ መንገድ", ["en", "am"]) == ("ኃይለ ሥላሴ", "ኃይለ ሥላሴ መንገድ", False)
    assert normalize_street("83723 Track", ["en", "af"]) == ("", "83723 Track", True)
    assert normalize_street("Voortrekkerweg", ["en", "af"]) == ("voortrekker", "Voortrekkerweg", False)
    assert normalize_street("Layin Baba Manjo", ["en"]) == ("baba manjo", "Layin Baba Manjo", False)
    assert normalize_street("Barabara ya Nyerere", ["en", "sw"]) == ("nyerere", "Barabara ya Nyerere", False)
    assert normalize_street("Arabe Independence", ["mg", "fr"]) == ("independence", "Arabe Independence", False)
    assert normalize_street("Wadada Maka Al-Mukarama", ["so", "en"]) == ("maka al mukarama", "Wadada Maka Al-Mukarama", False)


def test_indian_normalization():
    langs = ["en", "en_in"]
    # Road affixes & Indic scripts
    assert normalize_street("Mahatma Gandhi Marg", langs) == ("mahatma gandhi", "Mahatma Gandhi Marg", False)
    assert normalize_street("Anna Salai", langs) == ("anna", "Anna Salai", False)
    assert normalize_street("PC Sarkar Sarani", langs) == ("pc sarkar", "PC Sarkar Sarani", False)
    assert normalize_street("Shivaji Galli", langs) == ("shivaji", "Shivaji Galli", False)
    assert normalize_street("ब्रजमोहन मार्ग", langs) == ("ब्रजमोहन", "ब्रजमोहन मार्ग", False)
    assert normalize_street("Gandhi Chowk", langs) == ("gandhi", "Gandhi Chowk", False)
    assert normalize_street("Salar Jung Pul", langs) == ("salar jung", "Salar Jung Pul", False)
    # Dual-script Latin/Indic
    assert normalize_street("MG Road / एमजी रोड", langs) == ("mg", "MG Road", False)
    # Honorific titles & multi-token guard
    assert normalize_street("Sardar Vallabhbhai Patel Road", langs) == ("vallabhbhai patel", "Sardar Vallabhbhai Patel Road", False)
    assert normalize_street("Pandit Madan Mohan Malviya Marg", langs) == ("madan mohan malviya", "Pandit Madan Mohan Malviya Marg", False)
    assert normalize_street("Sri Nagar Road", langs) == ("sri nagar", "Sri Nagar Road", False)
    # Numbered grids
    for num_st in ("1st Main Road", "7th B Cross Road", "Gali No. 8", "Street Number 3", "Lane 6/b", "V5 Road"):
        assert normalize_street(num_st, langs) == ("", num_st, True), num_st
    # Sub-lane collapsing
    assert normalize_street("Ajit Nagar Gali No. 5", langs) == ("ajit nagar", "Ajit Nagar Gali No. 5", False)
    assert normalize_street("Defence Colony 2nd Avenue", langs) == ("defence colony", "Defence Colony 2nd Avenue", False)
    # Highways & generic OSM placeholder noise dropped
    for noise in ("NH 44", "SH-35", "National Highway 44", "MDR 12", "Unknown Road", "Flyover", "Underpass", "Residential Road"):
        assert normalize_street(noise, langs) == ("", "", False), noise
    # Named streets preserved
    assert normalize_street("100 Feet Road", langs) == ("100 feet", "100 Feet Road", False)
    assert normalize_street("Main Road", langs) == ("main", "Main Road", False)


def test_middle_east_normalization():
    ar_en = ["ar", "en"]
    # Gulf numbered grids & post-suffix Arabic street types
    for num_st in ("14b شارع", "سكة 1525", "شارع 22ج", "سيكا 37b", "شارع 4 جادة 3", "Way 2323", "Roundabout 15"):
        assert normalize_street(num_st, ar_en) == ("", num_st, True), num_st
    assert normalize_street_with_tags("سكة 2323", {"en": "Way 2323"}, ar_en) == ("", "", "سكة 2323", True)

    # Iraqi Mahalla-Zukak & Kurdish Sorani/Bahdini
    iq_langs = ["ar", "en", "ku"]
    for num_st in ("612-22", "201-137"):
        assert normalize_street(num_st, iq_langs) == ("", num_st, True), num_st
    assert normalize_street("شەقامی هاشم عەبدوڵڵا ٢١٦-٤٧", iq_langs)[0] == "هاشم عەبدوڵڵا"
    assert normalize_street("كولانا ملبورن", iq_langs)[0] == "ملبورن"

    # Syrian bidi control stripping & Jordanian sub-alley stripping
    assert normalize_street("\u202bابن بطوطة\u202c\u200e", ar_en) == ("ابن بطوطه", "ابن بطوطة", False)
    assert normalize_street("شارع \u202bابن بطوطة\u202c\u200e", ar_en) == ("ابن بطوطه", "شارع ابن بطوطة", False)
    assert normalize_street("فيصل فرحان الجربا ممر 1", ar_en) == ("فيصل فرحان الجربا", "فيصل فرحان الجربا ممر 1", False)

    # Persian normalization, ZWNJ folding, width prefixes, ordinals, and historical dates
    fa_en = ["fa", "en"]
    assert normalize_street("خیابان ولی‌عصر", fa_en) == ("ولي عصر", "خیابان ولی\u200cعصر", False)
    assert normalize_street("بلوار برادران اصغری", fa_en) == ("برادران اصغري", "بلوار برادران اصغری", False)
    assert normalize_street("مختار سلیمانی شرقی", fa_en) == ("مختار سليماني", "مختار سلیمانی شرقی", False)
    assert normalize_street("لادن ۵", fa_en) == ("لادن", "لادن ۵", False)
    assert normalize_street("۸ متری طالقانی", fa_en) == ("طالقاني", "۸ متری طالقانی", False)
    assert normalize_street("یازدهم", fa_en) == ("", "یازدهم", True)
    assert normalize_street("۱۴ متری", fa_en) == ("", "۱۴ متری", True)
    assert normalize_street("۱۵ خرداد", fa_en) == ("15 خرداد", "۱۵ خرداد", False)
    assert normalize_street("بدون نام", fa_en) == ("", "", False)

    # Oman Wilayat city display name cleanup
    assert clean_city_display_name("WILAYAT SALALAH", {"code": "OM"}) == "Salalah"
    assert clean_city_display_name("WILAYAT AS SEEB", {"code": "OM"}) == "As Seeb"


def test_multilingual_tag_unification():
    langs = ["nl", "fr", "de"]
    tuples = [
        {"nl": "Kerkstraat", "fr": "Rue de l'Église", "de": "Kirchstraße"},
        {"nl": "Kerkplein", "fr": "Place de l'Église", "de": "Kirchplatz"},
        {"nl": "Spoorwegstraat", "fr": "Rue du Chemin de Fer"},
        {"nl": "Kapelstraat", "fr": "Rue de la Chapelle"},
        {"nl": "Kapelweg", "fr": "Rue de la Chapelle"},
        {"nl": "Kapellestraat", "fr": "Rue de la Chapelle"},
        {"nl": "Kapelleplein", "fr": "Rue de la Chapelle"},
        {"nl": "Kapelleweg", "fr": "Rue de la Chapelle"},
        {"nl": "Kapellelaan", "fr": "Rue de la Chapelle"},
        {"nl": "Vossenstraat", "fr": "Rue des Renards"},
        {"nl": "Vossenlaan", "fr": "Rue des Renards"},
        {"nl": "Vossenweg", "fr": "Rue des Renards"},
        {"nl": "Vossenplein", "fr": "Place du Jeu de Balle"},
        {"nl": "Nieuwstraat", "fr": "Rue Neuve"},
        {"nl": "Nieuwplein", "fr": "Place Neuve"},
        {"nl": "Nieuwlaan", "fr": "Avenue Neuve"},
        {"nl": "Nieuwbrug", "fr": "Rue du Pont Neuf"},
    ]
    freq_hint = {
        "kerk": 90, "eglise": 60, "kirch": 3,
        "kapel": 55, "chapelle": 45, "kapelle": 35,
        "nieuw": 75, "neuve": 40,
        "vossen": 10, "renards": 5,
    }
    equiv_map, groups = build_multilingual_equiv_map(tuples, langs, key_freq_hint=freq_hint)

    # 3-way unification & 1-to-1 unique pair
    assert equiv_map["kerk"] == equiv_map["eglise"] == equiv_map["kirch"] == "kerk"
    assert equiv_map["spoorweg"] == equiv_map["chemin de fer"]
    # One-sided strong synonym
    assert equiv_map["kapel"] == equiv_map["kapelle"] == equiv_map["chapelle"] == "kapel"
    assert "chapelle" in groups["kapel"]
    # Noise rejection
    assert equiv_map["vossen"] == equiv_map["renards"]
    assert "jeu de balle" not in equiv_map
    assert equiv_map["nieuw"] == equiv_map["neuve"]
    assert "pont neuf" not in equiv_map

    # Per-language tag resolution handles strings regex splitter missed
    assert normalize_street_with_tags(
        "Rue du Dam - Dam",
        {"nl": "Dam", "fr": "Rue du Dam"},
        langs,
        equiv_map=equiv_map,
    )[0] == "dam"

    # Monolingual + bilingual streets resolve to same unified canonical key
    for raw, tags in (
        ("Kerkstraat", None),
        ("Rue de l'Église", None),
        ("Kirchstraße", None),
        ("Rue de l'Église - Kerkstraat", {"nl": "Kerkstraat", "fr": "Rue de l'Église"}),
    ):
        assert normalize_street_with_tags(raw, tags, langs, equiv_map=equiv_map)[0] == "kerk"

    # Unmerged multi-tag disagreement resolves to higher-prevalence canonical key
    assert normalize_street_with_tags(
        "Rue de l'Église - Kerkstroot",
        {"nl": "Kerkstroot", "fr": "Rue de l'Église"},
        langs,
        equiv_map=equiv_map,
        key_freq_hint={"kerk": 150, "kerkstroot": 1},
    )[0] == "kerk"


def test_resolve_country_lang_tags_and_universal_rules():
    assert resolve_country_lang_tags({"code": "BE", "languages": ["nl", "fr", "de"]}) == [
        ("nl", ["nl"]),
        ("fr", ["fr"]),
        ("de", ["de"]),
    ]
    assert resolve_country_lang_tags({"code": "BR", "languages": ["pt", "pt_br"]}) == [
        ("pt", ["pt", "pt_br"]),
    ]
    assert resolve_country_lang_tags({"code": "HR", "languages": ["sr"], "lang_tags": {"hr": "sr"}}) == [
        ("hr", ["sr"]),
    ]
    assert resolve_country_lang_tags({"code": "GB", "languages": ["en", "cy"]}) == [
        ("en", ["en"]),
        ("cy", ["cy"]),
    ]

    # Welsh & English guard
    assert normalize_street("Heol y Môr", ["cy"])[0] == "mor"
    assert normalize_street("Ffordd Dewi Sant", ["cy"])[0] == "dewi sant"
    assert normalize_street("Stryd Fawr", ["cy"])[0] == "fawr"
    assert normalize_street("Park Road", ["en", "cy"])[0] == "park"

    # Basque & Romanian additions
    assert normalize_street("Cervantes ibilbidea", ["eu"])[0] == "cervantes"
    assert normalize_street("Stradela Mihail Frunze", ["ro"])[0] == "mihail frunze"

    # Explicit tag_rule_langs mapping (e.g. Luxembourgish lb -> German compound rules)
    tag_map = {"lb": ["de"], "fr": ["fr"]}
    lu_tuples_de = [
        {"lb": "Bahnhofstraße", "fr": "Rue de la Gare"},
        {"lb": "Bahnhofplatz", "fr": "Place de la Gare"},
    ]
    equiv_map, _ = build_multilingual_equiv_map(
        lu_tuples_de,
        ["fr", "lb"],
        key_freq_hint={"gare": 5, "bahnhof": 2},
        tag_rule_langs=tag_map,
    )
    assert equiv_map["bahnhof"] == "gare"
    assert normalize_street_with_tags(
        "Rue de la Gare - Bahnhofstraße",
        {"lb": "Bahnhofstraße", "fr": "Rue de la Gare"},
        ["fr", "de"],
        equiv_map=equiv_map,
        tag_rule_langs=tag_map,
    )[0] == "gare"

    # Identity pairs prevent same-language renames from false-merging (e.g. BA Vidovdanska / Meše Selimovića)
    ba_tuples = [
        {"hr": "Vidovdanska", "sr": "Видовданска"},
        {"hr": "Vidovdanska", "sr": "Видовданска"},
        {"hr": "Meše Selimovića", "sr": "Меше Селимовића"},
        {"hr": "Meše Selimovića", "sr": "Меше Селимовића"},
        {"hr": "Vidovdanska", "sr": "Меше Селимовића"},
    ]
    ba_eq, _ = build_multilingual_equiv_map(
        ba_tuples,
        ["hr", "sr"],
        tag_rule_langs={"hr": ["sr"], "sr": ["sr"]},
    )
    assert "vidovdanska" not in ba_eq and "mese selimovica" not in ba_eq

    # Homonym polysemy guard prevents chaining unrelated words through folded homonym (FI back/bäck)
    fi_tuples = [
        {"fi": "Mäkitie", "sv": "Backvägen"},
        {"fi": "Mäkikatu", "sv": "Backgatan"},
        {"fi": "Mäkipolku", "sv": "Backstigen"},
        {"fi": "Purotie", "sv": "Bäckvägen"},
        {"fi": "Purokatu", "sv": "Bäckgatan"},
    ]
    fi_eq, _ = build_multilingual_equiv_map(fi_tuples, ["fi", "sv"])
    assert fi_eq.get("maki") == fi_eq.get("back")
    assert fi_eq.get("puro") != fi_eq.get("maki")

    # Non-bilingual raw_primary stays intact when primary language tag is omitted in names.common
    assert normalize_street_with_tags(
        "Greenfield Drive",
        {"ga": "Céide an Ghoirt Ghlais"},
        ["en", "ga"],
    )[0] == "greenfield"


def test_road_width_country_mapping():
    cfg = json.loads((ROOT / "config" / "countries.json").read_text(encoding="utf-8"))
    upstream_absent_ms = {"CN", "JP", "KR", "HK", "MO", "BM", "GL", "KP", "NF", "PM", "SJ"}
    for c in cfg["countries"]:
        code = c["code"]
        assert code in ISO2_TO_MS_CODES, f"Missing Microsoft Road Detections mapping for {code}"
        if code in upstream_absent_ms:
            assert ISO2_TO_MS_CODES[code] == [], f"Expected empty MS mapping for upstream-absent {code}"
        else:
            assert ISO2_TO_MS_CODES[code], f"Empty Microsoft Road Detections mapping for {code}"
    assert "NY" not in ISO2_TO_MS_CODES
    assert ISO2_TO_MS_CODES["XK"] == ["XKS"]
    assert ISO2_TO_MS_CODES["IL"] == ["ISR", "XXW", "XXH"]
    assert ISO2_TO_MS_CODES["FI"] == ["FIN", "ALA"]
    assert ISO2_TO_MS_CODES["US"] == ["USA"]
    assert ISO2_TO_MS_CODES["CA"] == ["CAN"]
    assert ISO2_TO_MS_CODES["MX"] == ["MEX"]
    assert ISO2_TO_MS_CODES["PR"] == ["PRI"]
    for sa_code in ("BR", "AR", "CO", "PE", "VE", "CL", "EC", "BO", "PY", "UY", "GY", "SR", "GF"):
        assert sa_code in ISO2_TO_MS_CODES and ISO2_TO_MS_CODES[sa_code]
    for na_code in (
        "US", "CA", "MX", "BZ", "GT", "HN", "SV", "NI", "CR", "PA",
        "CU", "DO", "HT", "PR", "GP", "MQ", "JM", "TT", "BS", "LC", "KY",
    ):
        assert na_code in ISO2_TO_MS_CODES and ISO2_TO_MS_CODES[na_code]
    for af_tr_code in (
        "TR", "MA", "DZ", "TN", "LY", "EG", "SD", "ML", "SN", "GM", "GN", "SL",
        "LR", "CI", "BF", "GH", "TG", "BJ", "NG", "CV", "CM", "GQ", "GA", "CG",
        "CD", "AO", "SS", "DJ", "ET", "SO", "KE", "UG", "BI", "TZ", "MW", "MZ",
        "ZM", "ZW", "MG", "MU", "RE", "YT", "NA", "BW", "ZA", "LS", "SZ",
    ):
        assert af_tr_code in ISO2_TO_MS_CODES and ISO2_TO_MS_CODES[af_tr_code]
    assert ISO2_TO_MS_CODES["IN"] == ["IND", "PAK"]
    for me_code in ("SA", "AE", "QA", "BH", "KW", "OM", "YE", "JO", "LB", "SY", "IQ", "IR"):
        assert me_code in ISO2_TO_MS_CODES and ISO2_TO_MS_CODES[me_code]
    for new_code in (
        "KZ", "UZ", "KG", "TJ", "TM", "AF", "MN", "GE", "AM", "AZ",
        "ID", "TH", "VN", "PH", "MY", "SG", "MM", "KH", "LA", "BN",
        "AU", "NZ", "PG", "FJ", "NC", "PF", "VU",
    ):
        assert new_code in ISO2_TO_MS_CODES and ISO2_TO_MS_CODES[new_code]
    assert ISO2_TO_MS_CODES["PS"] == ["XXW", "XXG", "ISR", "JOR", "EGY"]


def test_generated_outputs_integrity():
    from build_city_quality import read_json_or_parts

    def _has_json_or_parts(path: Path) -> bool:
        return path.exists() or (path.parent / f"{path.name}.part01").exists()

    summary_path = ROOT / "data" / "summary.json"
    if not summary_path.exists():
        return
    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    countries = summary.get("countries", [])
    assert len(countries) >= 1
    assert summary.get("total_with_road_width", 0) > 10000

    cfg_by_cc = {
        c["code"]: c
        for c in json.loads((ROOT / "config" / "countries.json").read_text(encoding="utf-8"))["countries"]
    }
    for c in countries:
        code = c["code"]
        c_min = cfg_by_cc[code].get("min_streets", 20)
        cpath = ROOT / "data" / "countries" / f"{code}.json"
        spath = ROOT / "data" / "search" / f"{code}.json"
        assert _has_json_or_parts(cpath), f"Missing {cpath}"
        assert _has_json_or_parts(spath), f"Missing {spath}"

        cities = read_json_or_parts(cpath)
        assert len(cities) == c["cities_count"]
        assert c.get("length_by_tier"), f"Missing length_by_tier in {code}"
        if c["cities_count"] >= 5:
            assert c.get("scaling", {}).get("streets_vs_built_area"), f"Missing built-area scaling in {code}"
        for city in cities:
            assert city["streets"] >= 5, city["name"]
            if city["streets"] < c_min:
                assert city["numbered_pct"] > 0, city["name"]
                if city["numbered_pct"] < 100.0:
                    assert round(city["streets"] / (1.0 - city["numbered_pct"] / 100.0)) >= c_min, city["name"]
            assert 0 <= city["pure_exclusive"] <= city["streets"], city["name"]
            assert city["rarity_sum_sqrt"] <= city["streets"] + 0.2, city["name"]
            assert 0.0 <= city["rarity_mean_sqrt"] <= 100.0, city["name"]
            assert 0.0 <= city["rarity_len_sqrt"] <= 100.0, city["name"]
            assert 0.0 <= city["rarity_mean_idf"] <= 100.0, city["name"]
            assert 0.0 <= city["rarity_mean_log"] <= 100.0, city["name"]
            assert city["built_area_km2"] is not None and city["built_area_km2"] > 0, city["name"]
            assert city["muni_area_km2"] is not None and city["built_area_km2"] <= city["muni_area_km2"] + 0.05, city["name"]
            assert city["total_street_km"] > 0 and city["median_street_m"] > 0, city["name"]
            assert city["lat"] is not None and city["lon"] is not None, city["name"]
            if city.get("mean_width_m") is not None:
                assert 2.0 <= city["mean_width_m"] <= 45.0, city["name"]
                assert (
                    city["p25_width_m"]
                    <= city["median_width_m"]
                    <= city["p75_width_m"]
                    <= city["p90_width_m"]
                ), city["name"]
                assert 0.0 <= city["wide_road_pct"] <= 100.0, city["name"]
                assert city["ms_road_segs"] >= 10, city["name"]
                if code == "FI" and city["name"] in ("Kajaani", "Muurame"):
                    assert city["mean_width_m"] < 12.0, f"CNN artifact regression in {city['name']}: {city['mean_width_m']}"
                    assert city["median_width_m"] < 15.0, f"CNN artifact regression in {city['name']}: {city['median_width_m']}"

    be_search_path = ROOT / "data" / "search" / "BE.json"
    be_cities_path = ROOT / "data" / "countries" / "BE.json"
    if be_search_path.exists() and be_cities_path.exists():
        be_search = json.loads(be_search_path.read_text(encoding="utf-8"))
        kerk_entry = be_search["streets"].get("kerk")
        molen_entry = be_search["streets"].get("molen")
        assert kerk_entry is not None and kerk_entry[1] >= 140
        assert len(kerk_entry) >= 4 and "eglise" in kerk_entry[3]
        assert molen_entry is not None and molen_entry[1] >= 140
        assert len(molen_entry) >= 4 and "moulin" in molen_entry[3]
        be_cities = json.loads(be_cities_path.read_text(encoding="utf-8"))
        bxl = next((c for c in be_cities if c["name"] == "Brussels"), None)
        assert bxl is not None and bxl["rarity_mean_sqrt"] < 74.0

    fi_search_path = ROOT / "data" / "search" / "FI.json"
    if fi_search_path.exists():
        fi_search = json.loads(fi_search_path.read_text(encoding="utf-8"))
        koivu_entry = fi_search["streets"].get("koivu")
        assert koivu_entry is not None and len(koivu_entry) >= 4 and "bjork" in koivu_entry[3]

    ch_search_path = ROOT / "data" / "search" / "CH.json"
    if ch_search_path.exists():
        ch_search = json.loads(ch_search_path.read_text(encoding="utf-8"))
        bahnhof_entry = ch_search["streets"].get("bahnhof")
        assert (
            bahnhof_entry is not None
            and len(bahnhof_entry) >= 4
            and "gare" in bahnhof_entry[3]
            and "stazione" in bahnhof_entry[3]
        )

    # Global coverage (Issue #22): zero benchmarks, NY removed & NYC unified in US
    by_cc = {c["code"]: c for c in countries}
    assert "NY" not in by_cc
    assert not any(c.get("is_benchmark") for c in countries)
    assert by_cc["SG"]["cities_count"] == 1
    assert by_cc["HK"]["cities_count"] == 1
    assert by_cc["MO"]["cities_count"] == 1
    assert summary["total_countries"] == len(countries) == 239
    assert summary["total_cities"] == sum(c["cities_count"] for c in countries)
    assert summary["total_city_streets"] == sum(c["total_city_streets"] for c in countries)
    assert summary["total_with_road_width"] <= summary["total_cities"]
    assert summary["total_with_founded_year"] <= summary["total_cities"]
    for cross in summary.get("cross_country_shared", []):
        assert "NY" not in cross.get("by_country", {}), cross["key"]

    us_cities = read_json_or_parts(ROOT / "data" / "countries" / "US.json")
    nyc = [c for c in us_cities if c["name"] == "New York"]
    assert len(nyc) == 1
    assert nyc[0]["population"] > 8_000_000
    assert nyc[0]["streets"] >= 4000
    assert nyc[0]["mean_width_m"] is not None
    assert nyc[0]["founded_year"] == 1624
    for bname in ("Manhattan", "Brooklyn", "Queens", "The Bronx", "Staten Island"):
        assert not any(c["name"] == bname and c.get("region") == "New York" for c in us_cities), bname
    assert any(c["name"] == "Manhattan" and c.get("region") == "Kansas" for c in us_cities)
    assert any(c["name"] == "Brooklyn" and c.get("region") == "Ohio" for c in us_cities)

    for cc in (
        "AD", "LI", "SM", "MC", "VA", "BB", "FO", "GL", "AW", "CW", "GI",
        "JE", "GG", "IM", "FK", "MV", "KP", "TL", "RW", "GW", "MR", "ER",
        "GU", "WS", "AX", "TV", "NU", "PN",
    ):
        assert cc in by_cc and by_cc[cc]["cities_count"] >= 1, cc
    for cc, cap in (("RW", "Kigali"), ("ER", "Asmara"), ("GW", "Bissau"), ("MR", "Nouakchott")):
        cs = json.loads((ROOT / "data" / "countries" / f"{cc}.json").read_text(encoding="utf-8"))
        assert any(c["name"] == cap for c in cs), f"Missing {cap} in {cc}"

    # Central Asia, South Caucasus, Southeast Asia & Oceania city floors
    new_floors = {
        "KZ": 140, "UZ": 55, "KG": 35, "TJ": 10, "TM": 14, "AF": 7, "MN": 4,
        "GE": 25, "AM": 25, "AZ": 65,
        "ID": 230, "TH": 90, "VN": 130, "PH": 370, "MY": 95, "MM": 35, "KH": 5, "LA": 4, "BN": 7,
        "AU": 135, "NZ": 55, "PG": 13, "FJ": 4, "NC": 8, "PF": 3, "VU": 2,
        "PS": 10,
        "IL": 75,
        "PK": 63, "BD": 40, "NP": 20, "LK": 25, "BT": 2,
        "CN": 320, "JP": 637, "KR": 85, "TW": 148,
    }
    for cc, floor in new_floors.items():
        assert by_cc[cc]["cities_count"] >= floor, f"{cc}: {by_cc[cc]['cities_count']} < {floor}"

    # Palestine (PS) & Israel (IL) street-script routing integrity (Issue #27)
    he_moved = {
        "Jerusalem",
        "Ariel",
        "Maale Adumim",
        "Beitar Ilit",
        "Giv'at Ze'ev",
        "Beit Aryeh - Ofarim",
        "Modi'in Illit",
        "Efrat",
    }
    ps_arab_expected = {
        "Ramallah",
        "Gaza",
        "Nablus",
        "Hebron",
        "Jenin",
        "Bethlehem",
        "Jericho",
        "Jabalia",
        "Beit Sahur",
        "Tulkarm",
    }
    bad_councils = (
        "Mateh Binyamin Regional Council",
        "Gush Etzion Regional Council",
        "Har Hevron Regional Council",
        "Shomron Regional Council",
    )
    ps_cities = json.loads((ROOT / "data" / "countries" / "PS.json").read_text(encoding="utf-8"))
    ps_names = {c["name"] for c in ps_cities}
    il_cities = json.loads((ROOT / "data" / "countries" / "IL.json").read_text(encoding="utf-8"))
    il_names = {c["name"] for c in il_cities}

    assert len(ps_cities) == 10
    assert ps_names == ps_arab_expected
    assert not (ps_names & he_moved)
    for bad in bad_councils:
        assert bad not in ps_names, f"Regional council leaked into PS: {bad}"
        assert bad not in il_names, f"Regional council leaked into IL: {bad}"
    for c in ps_cities:
        assert c["settlement_group"] == "arab", c["name"]
        assert c["settlement_group_source"] == "overture_street_script_majority"
        assert 0.0 <= c["he_script_pct"] <= 15.0
        assert 0.0 <= c["ar_script_pct"] <= 100.0
        assert c["il_overlap_pct"] is not None and 0.0 <= c["il_overlap_pct"] <= 100.0
        assert c["il_pool_rarity_sqrt"] is not None and 0.0 <= c["il_pool_rarity_sqrt"] <= 100.0
        assert c["within_group_rarity_sqrt"] is not None
        assert c["mean_width_m"] is not None, c["name"]

    assert len(il_cities) == 75
    assert he_moved.issubset(il_names)
    assert not (il_names & ps_arab_expected)
    for c in il_cities:
        if c["name"] in he_moved:
            assert c["mean_width_m"] is not None, f"Missing width on moved IL city: {c['name']}"
    jer = next(c for c in il_cities if c["name"] == "Jerusalem")
    assert jer["founded_year"] == -4000

    assert by_cc["IR"]["cities_count"] >= 400
    assert by_cc["IQ"]["cities_count"] >= 40
    assert by_cc["SA"]["cities_count"] >= 32
    assert by_cc["SY"]["cities_count"] >= 14  # 22 -> 14 under urban-core scoping (#8)
    assert by_cc["OM"]["cities_count"] >= 8
    assert by_cc["YE"]["cities_count"] >= 8
    assert by_cc["AE"]["cities_count"] >= 7
    assert by_cc["JO"]["cities_count"] >= 6
    assert by_cc["LB"]["cities_count"] >= 5
    assert by_cc["BH"]["cities_count"] >= 4
    assert by_cc["KW"]["cities_count"] >= 3
    assert by_cc["QA"]["cities_count"] >= 2

    assert by_cc["CO"]["cities_count"] >= 260  # 356 -> 266 under urban-core scoping (#8)
    assert by_cc["GT"]["cities_count"] >= 35
    assert by_cc["HN"]["cities_count"] >= 20
    assert by_cc["NI"]["cities_count"] >= 38  # 44 -> 38 under urban-core scoping (#8)
    assert by_cc["CU"]["cities_count"] >= 90
    assert "1ra" not in {x["key"] for x in by_cc["CU"].get("top_shared", [])}

    mx_cities = json.loads((ROOT / "data" / "countries" / "MX.json").read_text(encoding="utf-8"))
    assert not any(c["name"].endswith(" Municipality") for c in mx_cities)

    # South Asia (Issue #18): PK Islamabad vs Rawalpindi separate, BD Rohingya camp excluded, BT Gelephu cleanup
    pk_cities = json.loads((ROOT / "data" / "countries" / "PK.json").read_text(encoding="utf-8"))
    pk_names = {c["name"] for c in pk_cities}
    assert "Islamabad" in pk_names and "Rawalpindi" in pk_names
    bd_cities = json.loads((ROOT / "data" / "countries" / "BD.json").read_text(encoding="utf-8"))
    assert not any("rohingya" in c["name"].lower() for c in bd_cities)
    bt_cities = json.loads((ROOT / "data" / "countries" / "BT.json").read_text(encoding="utf-8"))
    assert {c["name"] for c in bt_cities} == {"Thimphu", "Gelephu"}

    # East Asia (Issue #17): KR Gwangju unified separately from Gwangju-si, CN 4 municipalities, TW 9 cities
    assert by_cc["KP"]["cities_count"] >= 1
    kr_cities = json.loads((ROOT / "data" / "countries" / "KR.json").read_text(encoding="utf-8"))
    kr_names = {c["name"] for c in kr_cities}
    assert {"Seoul", "Busan", "Daegu", "Incheon", "Gwangju", "Daejeon", "Ulsan", "Sejong", "Gwangju-si"}.issubset(kr_names)
    cn_names = {c["name"] for c in json.loads((ROOT / "data" / "countries" / "CN.json").read_text(encoding="utf-8"))}
    assert {"Beijing", "Shanghai", "Tianjin", "Chongqing"}.issubset(cn_names)
    tw_names = {c["name"] for c in json.loads((ROOT / "data" / "countries" / "TW.json").read_text(encoding="utf-8"))}
    assert {"Taipei", "New Taipei", "Taoyuan", "Taichung", "Tainan", "Kaohsiung", "Keelung", "Hsinchu", "Chiayi"}.issubset(tw_names)


def test_anomalies_json_integrity():
    anom_path = ROOT / "data" / "anomalies.json"
    assert anom_path.exists(), f"Missing {anom_path}"
    data = json.loads(anom_path.read_text(encoding="utf-8"))

    pc = data.get("prestige_countries", {})
    for cc in ("IL", "IT", "BY"):
        assert cc in pc, f"Missing {cc} in prestige_countries"
        entry = pc[cc]
        assert entry["cities_count"] > 0
        assert entry["match_pct"] > 80.0
        assert len(entry["items"]) >= 20
        for item in entry["items"]:
            assert item["len_m"] > 0
            assert 3.0 <= item["width_m"] <= 45.0
            assert item["n"] >= 5
        assert entry["asymmetric"].get("short_narrow")

    il_cats = data.get("il_category_summary", [])
    assert len(il_cats) == 6
    intl = data.get("international_divide", [])
    assert len(intl) >= 6
    cross = data.get("cross_border_cliches", [])
    assert len(cross) >= 15 and cross[0]["n_countries"] >= 15
    for row in cross:
        assert "NY" not in row.get("countries", []), row["key"]
    audit = data.get("ml_artifact_audit", [])
    assert len(audit) >= 4
    for row in audit:
        if not row["is_control"]:
            assert row["after_mean_w"] < row["before_mean_w"]
            assert row["after_mean_w"] < 12.0

    rural_audit = data.get("rural_wide_road_audit", [])
    assert isinstance(rural_audit, list) and len(rural_audit) >= 1
    for row in rural_audit:
        assert row["wide_road_pct"] >= 80.0
        assert row["cause"] in ("z17_low_lat_unpaved", "rural_polygon_sprawl", "extreme_wide_outlier")

    gaps_audit = data.get("ms_coverage_gaps_audit", [])
    # Metric v2 (urban-core geometry, #8): JP/CN/GL lost rural municipalities,
    # RU 18 (was 19), and PH/PT/PY each gained a width-less city.
    assert isinstance(gaps_audit, list) and len(gaps_audit) == 20
    assert {g["code"]: g["missing_count"] for g in gaps_audit} == {
        "JP": 637,
        "CN": 337,
        "KR": 89,
        "CH": 27,
        "RU": 19,
        "BM": 11,
        "VN": 11,
        "UA": 4,
        "GL": 2,
        "HK": 1,
        "KP": 1,
        "MD": 1,
        "MO": 1,
        "NF": 1,
        "PH": 1,
        "PM": 1,
        "PN": 1,
        "PT": 1,
        "PY": 1,
        "SJ": 1,
    }


def test_wikidata_founding_helpers():
    # BCE & out-of-range parsing (Athens cliff -7000 BCE supported; year 0 & >2026 rejected)
    assert _parse_wikidata_year([{"mainsnak": {"datavalue": {"type": "time", "value": {"time": "-7000-01-01T00:00:00Z"}}}}]) == -7000
    assert _parse_wikidata_year([{"mainsnak": {"datavalue": {"type": "time", "value": {"time": "-0575-00-00T00:00:00Z"}}}}]) == -575
    assert _parse_wikidata_year([{"mainsnak": {"datavalue": {"type": "time", "value": {"time": "+0000-01-01T00:00:00Z"}}}}]) is None
    assert _parse_wikidata_year([{"mainsnak": {"datavalue": {"type": "time", "value": {"time": "+2050-01-01T00:00:00Z"}}}}]) is None
    assert _parse_wikidata_year([{"mainsnak": {"datavalue": {"type": "time", "value": {"time": "-15000-01-01T00:00:00Z"}}}}]) is None

    # Administrative wrapper stripping
    assert "Cascais" in _clean_city_name_candidates("Cascais e Estoril", cc="PT")
    assert _clean_city_name_candidates("Comune di Napoli", cc="IT")[0] == "Napoli"
    assert _clean_city_name_candidates("City of London", cc="GB")[0] == "London"
    assert _clean_city_name_candidates("Grad Beograd", cc="RS")[0] == "Beograd"

    # Merger detection & historical predecessor resolution
    reform_p31 = next(iter(ADMIN_REFORM_P31))
    assert _is_merger_entity({"y_inc": 2007, "p1365": ["Q_OLD"], "p31": []}, 2007) is True
    assert _is_merger_entity({"y_inc": 2011, "p1365": [], "p31": [reform_p31]}, 2011) is True
    assert _is_merger_entity({"y_inc": 1978, "p1365": [], "p31": ["Q515"]}, 1978) is False
    assert _is_merger_entity({"y_inc": 1920, "p1365": ["Q_OLD"], "p31": []}, 1920) is False

    ent_map = {
        "Q_MUNI": {"y_inc": 2007, "y_rec": None, "p36": ["Q_CAP"], "p1365": ["Q_OLD"], "p131": [], "p31": [reform_p31]},
        "Q_OLD": {"y_inc": 1970, "y_rec": None, "p36": [], "p1365": [], "p131": [], "p31": [reform_p31]},
        "Q_CAP": {"y_inc": 1001, "y_rec": None, "p36": [], "p1365": [], "p131": [], "p31": ["Q515"]},
        "Q_BARE_MERGER": {"y_inc": 2013, "y_rec": None, "p36": [], "p1365": [], "p131": [], "p31": [reform_p31]},
        "Q_MODERN_TOWN": {"y_inc": 1978, "y_rec": None, "p36": [], "p1365": [], "p131": [], "p31": ["Q515"]},
    }
    assert _resolve_best_founded_year("Q_MUNI", [], ent_map, ["Aarhus"]) == (1001, "founded")
    assert _resolve_best_founded_year("Q_BARE_MERGER", [], ent_map, ["Merged Muni"]) == (None, None)
    assert _resolve_best_founded_year("Q_MODERN_TOWN", [], ent_map, ["New Town"]) == (1978, "founded")


def test_road_width_border_partitions_and_audit():
    assert {"CHE", "FRA", "DEU", "ITA", "AUT"}.issubset(set(ISO2_TO_MS_CODES["CH"]))
    assert {"MDA", "ROU", "UKR"}.issubset(set(ISO2_TO_MS_CODES["MD"]))
    assert {"UKR", "POL", "ROU", "SVK", "HUN", "BLR", "MDA"}.issubset(set(ISO2_TO_MS_CODES["UA"]))
    assert {"RUS", "BLR", "UKR", "KAZ", "FIN", "EST", "LVA", "LTU", "POL"}.issubset(set(ISO2_TO_MS_CODES["RU"]))

    sample = {
        "BR": [
            {
                "id": "c1",
                "name": "Rural Amazon Town",
                "lat": -11.1,
                "lon": -62.3,
                "streets": 50,
                "population": 10000,
                "built_share_pct": 0.5,
                "ms_road_segs": 300,
                "mean_width_m": 15.6,
                "median_width_m": 15.2,
                "wide_road_pct": 92.0,
            },
            {
                "id": "c2",
                "name": "Normal Town",
                "lat": -23.5,
                "lon": -46.6,
                "streets": 500,
                "population": 100000,
                "built_share_pct": 40.0,
                "ms_road_segs": 4000,
                "mean_width_m": 9.8,
                "median_width_m": 9.5,
                "wide_road_pct": 18.0,
            },
        ],
        "DE": [
            {
                "id": "c3",
                "name": "Sprawl Commune",
                "lat": 51.0,
                "lon": 10.0,
                "streets": 40,
                "population": 4000,
                "built_share_pct": 2.0,
                "ms_road_segs": 120,
                "mean_width_m": 22.0,
                "median_width_m": 21.0,
                "wide_road_pct": 85.0,
            },
        ],
    }
    audited = audit_rural_wide_outliers(sample, wide_threshold=80.0)
    assert len(audited) == 2
    by_id = {r["id"]: r for r in audited}
    assert by_id["c1"]["cause"] == "z17_low_lat_unpaved"
    assert by_id["c3"]["cause"] == "rural_polygon_sprawl"
    assert "c2" not in by_id


def test_themes_morphological_lemmas_and_precision():
    rules = load_lang_rules()

    # Inflected South / East / West Slavic, Baltic, and Greek lemma extraction
    assert "meša selimović" in _extract_clean_street_queries("Ulica Meše Selimovića", "mese selimovica", ["bs", "hr", "sr"], rules)
    assert "ivo andrić" in _extract_clean_street_queries("Ive Andrića", "ive andrica", ["hr", "sr"], rules)
    assert "njegoš" in _extract_clean_street_queries("Njegoševa", "njegoseva", ["sr"], rules)
    assert "cankar" in _extract_clean_street_queries("Cankarjeva ulica", "cankarjeva", ["sl"], rules)
    assert "prešeren" in _extract_clean_street_queries("Prešernova ulica", "presernova", ["sl"], rules)
    assert "aškerc" in _extract_clean_street_queries("Aškerčeva ulica", "askerceva", ["sl"], rules)

    assert "леся українка" in _extract_clean_street_queries("вулиця Лесі Українки", "lesi ukrayinky", ["uk"], rules)
    assert "богдан хмельницький" in _extract_clean_street_queries("вулиця Богдана Хмельницького", "bohdana khmelnytskoho", ["uk"], rules)
    assert "незалежність" in _extract_clean_street_queries("вулиця Незалежності", "nezalezhnosti", ["uk"], rules)

    assert "božena němcová" in _extract_clean_street_queries("Boženy Němcové", "bozeny nemcove", ["cs"], rules)
    assert "štúr" in _extract_clean_street_queries("Štúrova", "sturova", ["sk"], rules)
    assert "havlíček" in _extract_clean_street_queries("Havlíčkova", "havlickova", ["cs"], rules)

    assert "brīvība" in _extract_clean_street_queries("Brīvības iela", "brivibas", ["lv"], rules)
    assert "zvaigzne" in _extract_clean_street_queries("Zvaigžņu iela", "zvaigznu", ["lv"], rules)
    assert "vytautas" in _extract_clean_street_queries("Vytauto g.", "vytauto", ["lt"], rules)
    assert "žemaitė" in _extract_clean_street_queries("Žemaitės g.", "zemaites", ["lt"], rules)
    assert "kudirka" in _extract_clean_street_queries("V. Kudirkos g.", "v kudirkos", ["lt"], rules)

    assert "ελευθεριος βενιζελος" in _extract_clean_street_queries("Ελευθερίου Βενιζέλου", "eleytherioy venizeloy", ["el"], rules)
    assert "περικλής" in _extract_clean_street_queries("Περικλέους", "perikleoys", ["el"], rules)
    therm_qs = _extract_clean_street_queries("Θερμοπυλών", "thermopylon", ["el"], rules)
    assert "θερμοπυλες" in therm_qs or "θερμοπύλες" in therm_qs
    assert "παύλος μελάς" in _extract_clean_street_queries("Pavlou Mela / Παύλου Μελά", "pavlou mela", ["el"], rules)

    # Direct QID classification
    empty_ent = {"p31": [], "p279": [], "desc_en": ""}
    assert _classify_linked_entity(empty_ent, "Q4421") == ("flora", None)
    assert _classify_linked_entity(empty_ent, "Q491") == ("ideals", None)
    assert _classify_linked_entity(empty_ent, "Q4022") == ("nature", None)

    # Precision guardrails: reject foreign low-sitelink human, acronym collision, comma-inverted alias, and adjective human match
    ents = {
        "Q16233540": {
            "labels": {"en": "Kriti Sanon"},
            "aliases": {},
            "desc_en": "Indian actress",
            "sitelink_count": 57,
            "sl_by_lang": {"en": "Kriti Sanon"},
            "p31": ["Q5"],
            "p279": [],
            "p21": ["Q6581072"],
            "p106": ["Q33999"],
            "p27": ["Q668"],
            "p17": [],
            "p411": [],
        },
        "Q309331": {
            "labels": {"en": "Ohio State University", "lv": "Ohaio Štata universitāte"},
            "aliases": {"en": ["OSU", "tOSU"]},
            "desc_en": "public university in Ohio",
            "sitelink_count": 56,
            "sl_by_lang": {"en": "Ohio State University"},
            "p31": ["Q3918"],
            "p279": [],
            "p21": [],
            "p106": [],
            "p27": [],
            "p17": ["Q30"],
            "p411": [],
        },
        "Q42188": {
            "labels": {"en": "Abel Tasman", "lv": "Ābels Tasmans"},
            "aliases": {"ru": ["Тасман, Абель"], "lv": ["Ābels Tasmāns"]},
            "desc_en": "Dutch explorer",
            "sitelink_count": 103,
            "sl_by_lang": {"en": "Abel Tasman", "lv": "Ābels Tasmans"},
            "p31": ["Q5"],
            "p279": [],
            "p21": ["Q6581097"],
            "p106": [],
            "p27": ["Q170072"],
            "p17": [],
            "p411": [],
        },
        "Q66828998": {
            "labels": {"en": "Yuliya Sokolovska", "cs": "Julija Sokolovská"},
            "aliases": {},
            "desc_en": "Ukrainian politician",
            "sitelink_count": 15,
            "sl_by_lang": {"en": "Yuliya Sokolovska"},
            "p31": ["Q5"],
            "p279": [],
            "p21": ["Q6581072"],
            "p106": ["Q82955"],
            "p27": ["Q212"],
            "p17": [],
            "p411": [],
        },
        "Q36159": {
            "labels": {"en": "LeBron James"},
            "aliases": {},
            "desc_en": "american basketball player (born 1984)",
            "sitelink_count": 115,
            "sl_by_lang": {"en": "LeBron James"},
            "p31": ["Q5"],
            "p279": [],
            "p21": ["Q6581097"],
            "p106": [],
            "p27": ["Q30"],
            "p17": [],
            "p411": [],
        },
        "Q481832": {
            "labels": {"en": "Amy Adams"},
            "aliases": {},
            "desc_en": "american actress (born 1974)",
            "sitelink_count": 98,
            "sl_by_lang": {"en": "Amy Adams"},
            "p31": ["Q5"],
            "p279": [],
            "p21": ["Q6581072"],
            "p106": [],
            "p27": ["Q30"],
            "p17": [],
            "p411": [],
        },
        "Q8409": {
            "labels": {"en": "Alexander the Great", "nl": "Alexander de Grote"},
            "aliases": {},
            "desc_en": "king of macedonia",
            "sitelink_count": 267,
            "sl_by_lang": {"en": "Alexander the Great", "nl": "Alexander de Grote"},
            "p31": ["Q5"],
            "p279": [],
            "p21": ["Q6581097"],
            "p106": [],
            "p27": ["Q83958"],
            "p17": [],
            "p411": [],
        },
        "Q513521": {
            "labels": {"en": "Groen", "nl": "Groen"},
            "aliases": {},
            "desc_en": "Flemish green political party",
            "sitelink_count": 29,
            "sl_by_lang": {"nl": "Groen"},
            "p31": ["Q7278"],
            "p279": [],
            "p21": [],
            "p106": [],
            "p27": [],
            "p17": ["Q31"],
            "p411": [],
        },
        "Q1216": {
            "labels": {"en": "Piedmont", "it": "Piemonte"},
            "aliases": {},
            "desc_en": "region in Italy",
            "sitelink_count": 156,
            "sl_by_lang": {"it": "Piemonte", "en": "Piedmont"},
            "p31": ["Q16110"],
            "p279": [],
            "p21": [],
            "p106": [],
            "p27": [],
            "p17": ["Q38"],
            "p411": [],
        },
    }
    cy_meta = {"qid": "Q229", "hist_qids": ["Q41"], "search_langs": ["el", "en"]}
    lv_meta = {"qid": "Q211", "hist_qids": ["Q15180", "Q34266"], "search_langs": ["lv", "en"]}
    cz_meta = {"qid": "Q213", "hist_qids": ["Q33946", "Q28513"], "search_langs": ["cs", "en"]}
    us_meta = {"qid": "Q30", "hist_qids": [], "search_langs": ["en"]}
    be_meta = {"qid": "Q31", "hist_qids": [], "search_langs": ["nl", "fr", "de", "en"]}
    it_meta = {"qid": "Q38", "hist_qids": [], "search_langs": ["it", "de", "en"]}

    assert pick_best_entity_for_street(["kriti", "kritis"], "kritis", ["Q16233540"], ents, cy_meta, disp="Kritis", cc="CY") is None
    assert pick_best_entity_for_street(["ošu"], "osu", ["Q309331"], ents, lv_meta, disp="Ošu iela", cc="LV") is None
    assert pick_best_entity_for_street(["ābeļs", "ābeļa"], "abelu", ["Q42188"], ents, lv_meta, disp="Ābeļu iela", cc="LV") is None
    assert pick_best_entity_for_street(["sokolovská"], "sokolovska", ["Q66828998"], ents, cz_meta, disp="Sokolovská", cc="CZ") is None
    assert pick_best_entity_for_street(["james"], "james", ["Q36159"], ents, us_meta, disp="James Street", cc="US") is None
    assert pick_best_entity_for_street(["adams"], "adams", ["Q481832"], ents, us_meta, disp="Adams Street", cc="US") is None
    assert pick_best_entity_for_street(["grote"], "grote", ["Q8409"], ents, be_meta, disp="Grote", cc="BE") is None
    assert pick_best_entity_for_street(["groen"], "groen", ["Q513521"], ents, be_meta, disp="Groenstraat", cc="BE") is None
    assert _classify_linked_entity(ents["Q1216"], "Q1216") == ("geography", None)
    picked_it = pick_best_entity_for_street(["piemonte"], "piemonte", ["Q1216"], ents, it_meta, disp="Via Piemonte", cc="IT")
    assert picked_it is not None and picked_it[0] == "Q1216" and picked_it[2] == "geography"


def test_themes_json_integrity():
    themes_path = ROOT / "data" / "themes.json"
    summary_path = ROOT / "data" / "summary.json"
    assert themes_path.exists(), f"Missing {themes_path}"
    data = json.loads(themes_path.read_text(encoding="utf-8"))
    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    cities_by_cc = {c["code"]: c["cities_count"] for c in summary["countries"]}

    themes_meta = data.get("themes_meta", [])
    assert len(themes_meta) == 9
    theme_ids = [t["id"] for t in themes_meta]

    uni = data.get("universal_concepts", [])
    assert len(uni) >= 100
    by_id = {u["id"]: u for u in uni}

    # Core cross-language recall checks
    assert by_id["school"]["n_countries"] >= 25
    assert by_id["church"]["n_countries"] >= 25
    assert by_id["railway_station"]["n_countries"] >= 20
    assert by_id["peace"]["n_countries"] >= 20
    mc = by_id.get("marie_curie")
    assert mc is not None and mc["qid"] == "Q7186"
    assert mc["n_countries"] >= 10 and mc["total_cities"] >= 700
    assert mc["gender"] == "female"

    # Precision & deduplication checks
    st_george = by_id.get("saint_george")
    if st_george and "GB" in st_george["by_country"]:
        assert st_george["by_country"]["GB"][1] not in ("george", "king george")
    bach = by_id.get("bach")
    if bach:
        for cc in ("DE", "AT", "CH"):
            if cc in bach["by_country"]:
                assert bach["by_country"][cc][1] != "bach"

    kc = by_id.get("karel_capek")
    if kc:
        assert "IN" not in kc["by_country"]

    for u in uni:
        assert "NY" not in u["by_country"], u["id"]
        for cc, val in u["by_country"].items():
            assert 1 <= val[2] <= cities_by_cc[cc], f"{u['id']} {cc}: {val}"

    profiles = data.get("country_profiles", [])
    assert len(profiles) == len(summary["countries"]) == 239
    prof_by_cc = {p["code"]: p for p in profiles}
    for cc in ("US", "IN", "IL", "FR", "IT"):
        assert prof_by_cc[cc]["top_n_evaluated"] == 250
    for p in profiles:
        cc = p["code"]
        if p["classified_count"] > 0:
            s_pct = sum(p["theme_shares"][tid] for tid in theme_ids)
            assert 99.0 <= s_pct <= 101.0, f"{cc} share sum {s_pct}"
        seen_qids: set[str] = set()
        for rows in (p.get("top_by_theme") or {}).values():
            for row in rows:
                assert 1 <= row[2] <= cities_by_cc[cc], f"{cc}: {row}"
                if row[4]:
                    assert row[4] not in seen_qids, f"Duplicate QID {row[4]} in {cc} top_by_theme"
                    seen_qids.add(row[4])

    genders = data.get("gender_balance", [])
    assert len(genders) == len(summary["countries"])
    gb_by_cc = {g["code"]: g for g in genders}
    for g in genders:
        cc = g["code"]
        if g["female_pct"] is not None:
            assert 0.0 <= g["female_pct"] <= 100.0, g
        for h in g.get("top_women", []) + g.get("top_men", []):
            assert 1 <= h["n"] <= cities_by_cc[cc], f"{cc}: {h}"

    # Deduplicated multi-variant entity counts & precision checks
    in_gandhi = next((h for h in gb_by_cc["IN"]["top_men"] if h["qid"] == "Q1001"), None)
    assert in_gandhi is not None and in_gandhi["n"] >= 90
    il_bg = next((h for h in gb_by_cc["IL"]["top_men"] if h["qid"] == "Q37610"), None)
    assert il_bg is not None and il_bg["n"] >= 30
    fr_curie = next((h for h in gb_by_cc["FR"]["top_women"] if h["qid"] == "Q7186"), None)
    assert fr_curie is not None and fr_curie["n"] >= 300
    il_shemer = next((h for h in gb_by_cc["IL"]["top_women"] if h["qid"] == "Q238719"), None)
    assert il_shemer is not None and il_shemer["n"] >= 20
    in_indira = next((h for h in gb_by_cc["IN"]["top_women"] if h["qid"] == "Q1149"), None)
    assert in_indira is not None and in_indira["n"] == 9 and in_indira["name"] != "Indira Lane"

    people = data.get("global_people", [])
    assert len(people) >= 25
    for p in people:
        assert "NY" not in {tc[0] for tc in p.get("top_countries", [])}, p["label"]


def test_asia_oceania_multilingual_normalization():
    # Vietnamese đ -> d ONLY for vi; Serbian Đ -> dj unchanged
    assert normalize_street("Đường Lê Lợi", ["vi"])[0] == "le loi"
    assert normalize_street("Đường Độc Lập", ["vi"])[0] == "doc lap"
    assert normalize_street("Đorđa Vajferta", ["sr"])[0] == "djordja vajferta"
    # Vietnamese hero surname Ngô preserved vs alley prefix Ngõ stripped
    assert normalize_street("Đường Ngô Quyền", ["vi"])[0] == "ngo quyen"
    assert normalize_street("Ngõ 12", ["vi"]) == ("", "Ngõ 12", True)
    assert normalize_street("Đường số 5", ["vi"]) == ("", "Đường số 5", True)
    # Vietnamese historical dates preserved (not flagged as numbered)
    assert normalize_street("Đường 30/4", ["vi"]) == ("30 4", "Đường 30/4", False)
    assert normalize_street("Đường 2/9", ["vi"]) == ("2 9", "Đường 2/9", False)
    # Malay Bunga Raya preserved vs Lorong 5 numbered
    assert normalize_street("Jalan Bunga Raya", ["ms"])[0] == "bunga raya"
    assert normalize_street("Lorong 5", ["ms"]) == ("", "Lorong 5", True)
    # Thai, Khmer, Lao & Burmese fused affixes, SEA digits & Mn marks
    assert normalize_street("ถนนสุขุมวิท", ["th"])[0] == "สุขุมวิท"
    assert normalize_street("ถนนเทศบาล 1", ["th"]) == ("", "ถนนเทศบาล 1", True)
    assert normalize_street("ถนน๑", ["th"]) == ("", "ถนน๑", True)
    assert normalize_street("ផ្លូវ 271", ["km"]) == ("", "ផ្លូវ 271", True)
    assert normalize_street("ປະຕູໄຊ", ["lo"])[0] == "ປະຕູໄຊ"
    assert normalize_street("ပြည်လမ်း", ["my"])[0] == "ပြည်"
    # Central Asia extended Cyrillic, Azeri, Georgian, Armenian, Dari
    assert normalize_street("Әбілқайыр хан даңғылы", ["kk", "ru"])[0] == "abilkajyr han"
    assert normalize_street("Қабанбай батыр көшесі", ["kk", "ru"])[0] == "kabanbaj batyr"
    assert normalize_street("Heydər Əliyev prospekti", ["az", "ru"])[0] == "heyder eliyev"
    assert normalize_street("რუსთაველის გამზირი", ["ka", "en", "ru"])[0] == "რუსთაველის"
    assert normalize_street("Աբովյան փողոց", ["hy", "ru", "en"])[0] == "աբովյան"
    assert normalize_street("سرک 3", ["fa", "ps", "en"]) == ("", "سرک 3", True)
    # Oceania: en_au 'The Esplanade'/'The Terrace', SH 1, Maori Te Ara, NC & PF French Pacific
    assert normalize_street("The Esplanade", ["en", "en_au"])[0] == "esplanade"
    assert normalize_street("The Terrace", ["en", "en_au", "mi"])[0] == "terrace"
    assert normalize_street("SH 1", ["en", "en_au"]) == ("", "", False)
    assert normalize_street("Te Ara o Taranaki", ["en", "en_au", "mi"])[0] == "taranaki"
    assert normalize_street("Route Territoriale 1", ["fr"]) == ("", "", False)
    assert normalize_street("Servitude Bambridge", ["fr"])[0] == "bambridge"


def test_ps_settlement_script_classification_and_overture_filter():
    from build_data import classify_settlement_group, is_hebrew_majority_city
    from extract_overture import _overture_country_sql

    assert _overture_country_sql("d.country", "IL") == "d.country = 'IL'"
    assert _overture_country_sql("d.country", ["XW", "XG"]) == "d.country IN ('XW', 'XG')"

    assert is_hebrew_majority_city(["רחוב הרצל", "שדרות בן גוריון", "Main St"]) is True
    assert is_hebrew_majority_city(["רחוב הרצל", "Main St"]) is False
    assert is_hebrew_majority_city(["רחוב / شارع א", "רחוב / شارع ب"]) is False
    assert is_hebrew_majority_city(["شارع فلسطين", "شارع صلاح الدين", "Main St"]) is False
    assert is_hebrew_majority_city([]) is False

    grp, src, he_p, ar_p = classify_settlement_group("c1", ["רחוב הרצל", "שדרות בן גוריון", "רחוב ז'בוטינסקי", "Main St"])
    assert (grp, src) == ("jewish", "overture_street_script_majority") and he_p == 75.0 and ar_p == 0.0

    grp, src, he_p, ar_p = classify_settlement_group("c2", ["شارع فلسطين", "شارع صلاح الدين", "Main St"])
    assert (grp, src) == ("arab", "overture_street_script_majority") and ar_p == 66.7 and he_p == 0.0

    grp, src, _, _ = classify_settlement_group("c3", ["רחוב א", "شارع أ", "Main St", "Park Rd"])
    assert (grp, src) == ("mixed", "overture_street_script_majority")

    grp, src, _, _ = classify_settlement_group("j1", ["רחוב יפו", "רחוב המלך דוד"], disputed_mixed_ids={"j1"})
    assert (grp, src) == ("mixed", "disputed_status_override")


def test_south_asia_multilingual_normalization():
    # Urdu / Pakistani English (PK)
    pk_langs = ["ur", "en", "en_pk"]
    assert normalize_street("قائم کالونی روڈ", pk_langs)[0] == "قايم كالوني"
    assert normalize_street("منگھوپیر روڈ", pk_langs)[0] == "منگھوپير"
    assert normalize_street("Shahrah-e-Qaddafi", pk_langs)[0] == "qaddafi"
    assert normalize_street("خیابان فردوسی", pk_langs)[0] == "فردوسي"
    assert normalize_street("پاکستان بازار روڈ", pk_langs)[0] == "پاكستان"
    assert normalize_street("اسٹریٹ 1", pk_langs) == ("", "اسٹریٹ 1", True)
    assert normalize_street("Street 1", pk_langs) == ("", "Street 1", True)
    assert normalize_street("Link Street 3", pk_langs) == ("", "Link Street 3", True)
    assert normalize_street("1 Main Street", pk_langs) == ("", "1 Main Street", True)
    assert normalize_street("L Block Road", pk_langs) == ("", "L Block Road", True)
    assert normalize_street("Korangi No.2.5 Road", pk_langs) == ("", "Korangi No.2.5 Road", True)
    assert normalize_street("بے نام", pk_langs) == ("", "", False)
    # Urdu Heh Goal folding: راستہ == راسته (prefix/suffix stripped cleanly)
    assert normalize_street("راستہ", pk_langs) == ("", "", False)
    # Multi-value lang_tags mapping
    assert resolve_country_lang_tags({
        "code": "PK",
        "languages": ["ur", "en", "en_pk"],
        "lang_tags": {"ur": "ur", "en": ["en", "en_pk"]},
    }) == [("ur", ["ur"]), ("en", ["en", "en_pk"])]

    # Bengali / Bangladeshi English (BD)
    bd_langs = ["bn", "en", "en_bd"]
    assert normalize_street("মিটফোর্ড রোড", bd_langs)[0] == "মিটফোর্ড"
    assert normalize_street("বেচারাম দেউড়ী লেন", bd_langs)[0] == "বেচারাম দেউড়ী"
    # NFC equivalence: U+09A1+U+09BC vs U+09DC
    assert normalize_street("আবুল হাসনাত সড়ক", bd_langs)[0] == normalize_street("আবুল হাসনাত সড়ক", bd_langs)[0]
    assert normalize_street("জহির রায়হান সরণী", bd_langs)[0] == "জহির রায়হান সরণী" or normalize_street("জহির রায়হান সরণী", bd_langs)[0] == "জহির রায়হান"
    assert normalize_street("রোড ১", bd_langs) == ("", "রোড ১", True)
    assert normalize_street("Road No. 5", bd_langs) == ("", "Road No. 5", True)
    assert normalize_street("1 No. Road", bd_langs) == ("", "1 No. Road", True)
    assert normalize_street("Road Added", bd_langs) == ("", "", False)

    # Nepali (NP) — Devanagari preserved in display, digits folded in key
    np_langs = ["ne", "en"]
    k_np, d_np, num_np = normalize_street("कृष्ण मार्ग", np_langs)
    assert k_np == "कृष्ण" and d_np == "कृष्ण मार्ग" and not num_np
    assert normalize_street("सुगन्डा मार्ग", np_langs)[0] == "सुगन्डा"
    assert normalize_street("ज्ञानोदय गल्ली", np_langs)[0] == "ज्ञानोदय"
    assert normalize_street("मनोहरा कोरिडोर", np_langs)[0] == "मनोहरा"
    assert normalize_street("एसओएस मार्गा", np_langs)[0] == "एसओएस"
    assert normalize_street("Buddha Nagar Marg", np_langs)[0] == "buddha nagar"

    # Sinhala / Tamil / English (LK)
    lk_langs = ["en", "si", "ta"]
    assert normalize_street("W. A. Silva Mawatha (High Street)", lk_langs)[1] == "W. A. Silva Mawatha"
    assert normalize_street("Kokila Road", lk_langs) == ("kokila", "Kokila Road", False)
    assert normalize_street("Dharmarama Road", lk_langs) == ("dharmarama", "Dharmarama Road", False)
    assert normalize_street("ගාලු පාර", lk_langs)[0] == "ගාලු"
    assert normalize_street("කොළඹ වීදිය", lk_langs)[0] == "කොළඹ"
    assert normalize_street("1st lane", lk_langs) == ("", "1st lane", True)
    assert normalize_street("2nd Chapel Lane", lk_langs)[0] == "chapel"
    assert normalize_street("2nd Cross Street", lk_langs) == ("", "2nd Cross Street", True)
    assert normalize_street("1st Cross Road", lk_langs) == ("", "1st Cross Road", True)
    assert normalize_street("May Rajina 1st Lane", lk_langs)[0] == "may rajina"
    assert normalize_street("Kannaki Amman Kovil 1st Cross Road", lk_langs)[0] == "kannaki amman kovil"
    assert normalize_street("چشتی سٹریٹ", pk_langs)[0] == "چشتي"
    assert normalize_street("Gali Number 55", pk_langs) == ("", "Gali Number 55", True)
    assert normalize_street("Street # 8", pk_langs) == ("", "Street # 8", True)
    assert normalize_street("Block-D", bd_langs) == ("", "Block-D", True)
    assert normalize_street("Line 15", bd_langs) == ("", "Line 15", True)

    # Dhivehi (MV) — Thaana vowel marks preserved, spaced & fused Magu stripped
    dv_langs = ["dv", "en"]
    assert normalize_street("ޗާންދަނީ މަގު", dv_langs)[0] == "ޗާންދަނީ"
    assert normalize_street("Thuthudidikoshimagu", dv_langs)[0] == "thuthudidikoshi"
    assert normalize_street("Tulip Hin'gun", dv_langs)[0] == "tulip"
    assert normalize_street("Mirihi Magu", dv_langs)[0] == "mirihi"

    # Bhutan / Dzongkha (BT)
    assert normalize_street("Lhaling Lam", ["dz", "en"])[0] == "lhaling"
    assert normalize_street("Pemaling Zam", ["dz", "en"])[0] == "pemaling"
    assert normalize_street("Thori Zur Lam 83 Kaa SW", ["dz", "en"])[0] == "thori"
    assert normalize_street("Dolay Zur Lam 106 SE", ["dz", "en"])[0] == "dolay"


def test_east_asia_multilingual_normalization():
    # China (Simplified & Traditional folded)
    zh = ["zh"]
    assert normalize_street("中关村南大街", zh)[0] == "中关村"
    assert normalize_street("延吉东路", zh)[0] == "延吉"
    assert normalize_street("双榆树东里西巷", zh)[0] == "双榆树东里"
    assert normalize_street("解放东路", zh)[0] == "解放"
    # Historical dates preserved (NOT flagged as numbered streets)
    assert normalize_street("八一路", zh) == ("八一", "八一路", False)
    assert normalize_street("五四路", zh) == ("五四", "五四路", False)
    assert normalize_street("二七路", zh) == ("二七", "二七路", False)
    # 2-char directional names stay intact
    assert normalize_street("华东路", zh)[0] == "华东"
    assert normalize_street("浦东大道", zh)[0] == "浦东"
    # Pure numbered roads & highway codes
    assert normalize_street("一路", zh) == ("", "一路", True)
    assert normalize_street("12号路", zh) == ("", "12号路", True)
    assert normalize_street("纬二路", zh) == ("", "纬二路", True)
    assert normalize_street("G107", zh) == ("", "", False)
    assert normalize_street("省道204", zh) == ("", "", False)

    # Taiwan section (段), lane (巷), alley (弄)
    assert normalize_street("忠孝路三段84巷", zh)[0] == "忠孝"
    assert normalize_street("力行路二段76巷1弄", zh)[0] == "力行"
    assert normalize_street("永安北路二段", zh)[0] == "永安"
    assert normalize_street("集賢路269巷", zh)[0] == "集贤"

    # Hong Kong (zh, en) & Macau (zh, pt) space-separated bilingual
    hk = ["zh", "en"]
    mo = ["zh", "pt"]
    assert normalize_street("貨櫃碼頭南路 Container Port Road South", hk)[0] == "货柜码头"
    assert normalize_street("青山公路－葵涌段 Castle Peak Road – Kwai Chung", hk)[0] == "青山"
    assert normalize_street("7號迴旋處 Roundabout No.7", hk)[2] is True
    assert normalize_street("鄉村馬路 Estrada da Aldeia", mo)[0] == "乡村"
    assert normalize_street("法令司士古街 Rua de António Francisco", mo)[0] == "法令司士古"
    assert normalize_street("離島醫院大馬路 Avenida do Hospital das Ilhas", mo)[0] == "离岛医院"

    # Japan (ja) — planning-road parenthetical unwrapping, route codes, kana dakuten preserved
    ja = ["ja"]
    assert normalize_street("弦巻通り", ja)[0] == "弦巻"
    assert normalize_street("都市計画道路補助第154号線（区役所西通り）", ja)[0] == "区役所西"
    assert normalize_street("一条通", ja) == ("一条", "一条通", False)
    assert normalize_street("三条通", ja) == ("三条", "三条通", False)
    assert normalize_street("四条通", ja) == ("四条", "四条通", False)
    assert normalize_street("補助54号線", ja) == ("", "", False)
    assert normalize_street("衣笠経35号線", ja) == ("", "", False)
    assert normalize_street("国道1号", ja) == ("", "", False)
    assert normalize_street("京都市道 西第三緯15号線", ja) == ("", "", False)
    assert normalize_street("青葉台１０号線", ja) == ("", "", False)
    assert normalize_street("南部1-1047号線", ja) == ("", "", False)
    assert normalize_street("広域基幹林道", ja) == ("", "", False)
    assert normalize_street("ばばどおり", ja)[0] == "ばば"
    assert normalize_street("6-85-15M", zh)[2] is True
    assert normalize_street("10M-21", zh)[2] is True
    assert normalize_street("Gosam-ro", ["ko"])[0] == "gosam"
    assert normalize_street("Seommal Bridge", ["ko"])[0] == "seommal"
    assert normalize_street("陳樂圍", mo)[0] == "陈乐"
    assert normalize_street("田灣徑", hk)[0] == "田湾"

    # Korea (ko) — 도로명주소 sub-alley collapsing & KP 거리
    ko = ["ko"]
    assert normalize_street("천호대로29길", ko)[0] == "천호"
    assert normalize_street("천호대로45가길", ko)[0] == "천호"
    assert normalize_street("왕산로32길", ko)[0] == "왕산"
    assert normalize_street("경동시장로10가길", ko)[0] == "경동시장"
    assert normalize_street("중앙로123번길", ko)[0] == "중앙"
    assert normalize_street("대학거리", ko)[0] == "대학"
    assert normalize_street("영웅거리", ko)[0] == "영웅"
    assert normalize_street("만수대거리", ko)[0] == "만수대"
    assert normalize_street("123번길", ko)[2] is True
    assert normalize_street("국도1호선", ko) == ("", "", False)


def test_thailand_normalization_and_data_regression():
    th = ["th", "en", "en_th"]
    en_th = ["en", "en_th"]
    assert resolve_country_lang_tags({
        "code": "TH",
        "languages": th,
        "lang_tags": {"th": "th", "en": ["en", "en_th"]},
    }) == [("th", ["th"]), ("en", ["en", "en_th"])]

    # Sub-soi / yaek collapsing & en_th bilingual prefixes
    assert normalize_street("ซอยเพชรเกษม 67 แยก 3", th)[0] == "เพชรเกษม"
    assert normalize_street("ซอยสยาม 3", th)[0] == "สยาม"
    assert normalize_street("ซอยสุขสวัสดิ์ 14/2", th)[0] == "สุขสวัสดิ์"
    assert normalize_street("ซอย 14 ชุมชนป่าขาม", th)[0] == "ชุมชนป่าขาม"
    assert normalize_street("ซอย แสนสุข3", th)[0] == "แสนสุข"
    assert normalize_street("Paknam Road Soi 2/2", en_th)[0] == "paknam"
    assert normalize_street("Soi Suk Sawat 16", en_th)[0] == "suk sawat"
    assert normalize_street("Thanon Tha Chang", en_th)[0] == "tha chang"

    # Protected royal names, Thai dates & numbered routes
    assert normalize_street("ซอยพระรามที่ 2 ซอย 90", th)[0] == "พระราม 2"
    assert normalize_street("ถนนพระรามที่ 2", th)[0] == "พระราม 2"
    assert normalize_street("พระราม2 ซอย71", th)[0] == "พระราม 2"
    assert normalize_street("ซอยเฉลิมพระเกียรติ ร.9 ซอย 65 แยก 1-2", th)[0] == "เฉลิมพระเกียรติ ร 9"
    assert normalize_street("ซอย 20 มิถุนา แยก 5", th)[0] == "20 มิถุนา"
    assert normalize_street("ถนนพุทธมณฑลสาย 4", th)[0] == "พุทธมณฑลสาย 4"

    # Thai sara am Unicode preservation & inverted tone normalization
    rd = normalize_street("ถนนราชดำเนิน", th)[0]
    assert rd == "ราชดำเนิน" and "\u0e33" in rd and "\u0e4d\u0e32" not in rd
    assert normalize_street("ถนนปากนำ้ซอย1", th)[0] == "ปากน้ำ"

    # Typos, service-road wrappers, noise, numbered streets & provincial routes
    assert normalize_street("ซฮยกำนันแม้น 5", th)[0] == "กำนันแม้น"
    assert normalize_street("ชอยประชาอุทิศ 75 แยก 12", th)[0] == "ประชาอุทิศ"
    assert normalize_street("ถนนราษฏร์อุทิศ", th)[0] == "ราษฎร์อุทิศ"
    assert normalize_street("ทางบริการด้านนอกของถนนกาญจนาภิเษก", th)[0] == "กาญจนาภิเษก"

    assert normalize_street("Soi 6", en_th) == ("", "Soi 6", True)
    assert normalize_street("Thetsaban 1 Road", en_th) == ("", "Thetsaban 1 Road", True)
    assert normalize_street("ซอย B1", th) == ("", "ซอย B1", True)
    assert normalize_street("ก5", th) == ("", "ก5", True)

    for noise in (
        "U-Turn",
        "Frontage Road",
        "Private road",
        "ซอยตัน",
        "บร.3048",
        "กพ.ถ47-015",
        "ทางบริการด้านซ้ายทาง ทางหลวงพิเศษหมายเลข 6",
    ):
        assert normalize_street(noise, th) == ("", "", False), noise

    # Data regressions on rebuilt TH artifacts
    th_search_txt = (ROOT / "data" / "search" / "TH.json").read_text(encoding="utf-8")
    assert "\u0e4d\u0e32" not in th_search_txt
    th_search_streets = json.loads(th_search_txt)["streets"]
    assert "พระรา" not in th_search_streets and "เพชรเกษ" not in th_search_streets
    th_cities = json.loads((ROOT / "data" / "countries" / "TH.json").read_text(encoding="utf-8"))
    bangkok = next(c for c in th_cities if c["name"] == "Bangkok")
    assert bangkok["streets"] < 6000


def test_afghanistan_normalization_and_data_regression():
    af = ["fa", "ps", "en", "en_af"]
    en_af = ["en", "en_af"]
    assert resolve_country_lang_tags({
        "code": "AF",
        "languages": af,
        "lang_tags": {"fa": ["fa", "en_af"], "ps": ["ps", "fa"], "en": ["en", "en_af"]},
    }) == [("fa", ["fa", "en_af"]), ("ps", ["ps", "fa"]), ("en", ["en", "en_af"])]

    # NGO / MRRD rural road-construction project descriptions dropped
    for proj in (
        "10km Asphalt road from Du Saraka Waleswaly Alishir to Waleswaly Alishir",
        "0.133km concrete surfaced road and drainage structure in parwan University",
        "11 km DBS Road From Beni Hisar to Qala-e-Khandar",
        "Periodic Maintenance of Safidkhar to Keshata Malezo",
        "سرک از پل غفار الی گرداب",
        "سرک چوک ساعت تا قرارگاه جمعه اسک",
        "د سوداګريزو خونو سړک د غره کلي څخه بيا تر بودلکه",
    ):
        assert normalize_street(proj, af) == ("", "", False), proj

    # Ordinals & numbered streets flagged
    for num_en in ("Third Alley", "First Alley", "Second Street"):
        assert normalize_street(num_en, en_af) == ("", num_en, True), num_en
    for num_af in (
        "دویمه کوڅه",
        "دریمه کوڅه",
        "سرک چهل متره",
        "سرک۱۷",
        "سرک ۷ ب",
        "Road#35—سړک۳۵",
        "گلی نمبر 4",
    ):
        assert normalize_street(num_af, af)[2] is True, num_af

    # Real urban streets preserved & normalized cleanly
    assert normalize_street("د پوهنتون سړک", af)[0] == "پوهنتون"
    assert normalize_street("Mohammad Jan Khan Watt", en_af)[0] == "mohammad jan khan"
    assert normalize_street("کوچه ملک خیل2", af)[0] == "ملك خيل"
    assert normalize_street("دمهاجرینودښارګوټی سرک نمبر011", af)[0] == "دمهاجرينودښارګوټي"
    assert normalize_street("چهل متره حاجی چمن", af)[0] == "حاجي چمن"
    assert normalize_street("جاده شهيد احمد شاه مسعود", af)[0] == "احمد شاه مسعود"

    # Data regressions on rebuilt AF artifacts
    af_cities = json.loads((ROOT / "data" / "countries" / "AF.json").read_text(encoding="utf-8"))
    assert 7 <= len(af_cities) < 15
    by_name = {c["name"]: c for c in af_cities}
    assert by_name["Kabul"]["streets"] >= 180
    assert by_name["Herat"]["streets"] >= 100
    af_search = json.loads((ROOT / "data" / "search" / "AF.json").read_text(encoding="utf-8"))["streets"]
    for bad in (
        "third",
        "first",
        "دويمه",
        "چهل متره",
        "11 km dbs road from beni hisar to qala e khandar",
        "د پوهنتون",
    ):
        assert bad not in af_search, bad


def test_microterritory_language_normalization():
    assert normalize_street("A.C. Evensens gøta", ["fo", "da"])[0] == "a c evensens"
    assert normalize_street("Ánavegur", ["fo", "da"])[0] == "ana"
    assert normalize_street("0rssivik Aqq.", ["kl", "da"])[0] == "0rssivik"
    assert normalize_street("Kaya Grandi", ["pap", "nl", "en", "es"])[0] == "grandi"
    assert normalize_street("Caya G. F. Betico Croes", ["pap", "nl", "en", "es"])[0] == "g f betico croes"





# --- #37 dataset manifest ---
from build_manifest import build_manifest, write_manifest  # noqa: E402

_SUMMARY = {
    "updated_at": "2026-12-22", "overture_release": "2026-11-18.0",
    "ms_road_detections_drop": "2025.04.28", "default_metric": "sqrt",
    "min_population": 10000, "min_streets": 20, "min_named_streets": 5,
    "total_countries": 239, "total_cities": 24694,
    "total_city_streets": 9348551, "total_with_founded_year": 10724,
    "total_with_road_width": 23507,
}


def test_manifest_schema_and_versions():
    m = build_manifest(_SUMMARY, "a" * 40, "2026-12-22T00:00:00Z")
    assert m["dataset_version"] == "2026-12-22+overture.2026-11-18.0"
    assert m["schema_version"] >= 1 and m["metric_version"] >= 1
    assert m["code_revision"] == "a" * 40
    assert [s["version"] for s in m["sources"]][:2] == ["2026-11-18.0", "2025.04.28"]
    assert m["coverage"]["cities"] == 24694
    assert m["coverage"]["cities_with_founded_year_pct"] == 43.4
    assert m["coverage"]["cities_with_road_width_pct"] == 95.2
    assert m["inclusion_thresholds"]["min_streets"] == 20


def test_manifest_missing_optional_fields():
    m = build_manifest({"updated_at": "2027-01-01", "overture_release": "x",
                        "total_cities": 0}, "unknown", "t")
    assert m["coverage"]["cities_with_founded_year_pct"] is None
    assert m["sources"][1]["version"] is None


def test_write_manifest_history_copy(tmp_path):
    m = write_manifest(_SUMMARY, tmp_path, sha="b" * 40,
                       built_at="2026-12-22T00:00:00Z")
    current = json.loads((tmp_path / "manifest.json").read_text())
    history = json.loads(
        (tmp_path / "manifests" / "2026-12-22-bbbbbbbb.json").read_text())
    assert current == history == m


def test_committed_manifest_matches_summary():
    summary = json.loads((ROOT / "data" / "summary.json").read_text())
    manifest = json.loads((ROOT / "data" / "manifest.json").read_text())
    assert manifest["coverage"]["cities"] == summary["total_cities"]
    assert manifest["coverage"]["countries"] == summary["total_countries"]
    assert manifest["snapshot_date"] == summary["updated_at"]


# --- #8 urban-core scoping ---
def test_core_roads_drops_rural_highway_keeps_urban_grid():
    import duckdb

    from extract_overture import _core_roads_sql

    con = duckdb.connect()
    con.execute(
        "CREATE TEMP TABLE joined_roads "
        "(city_id VARCHAR, street_name VARCHAR, adj_len_m DOUBLE, gx BIGINT, gy BIGINT)"
    )
    rows = []
    # Urban grid: two named streets sharing cells around (0,0)
    for gx in range(-1, 2):
        rows.append(("c1", "Main", 200.0, gx, 0))
        rows.append(("c1", "Oak", 200.0, gx, 0))
    # Buffer zone: single street 2 cells from an active cell -> kept
    rows.append(("c1", "Edge", 150.0, 3, 0))
    # Rural highway: one long segment per cell, far from the core -> dropped,
    # even though each segment alone exceeds the old 300m built-cell rule.
    for gx in range(10, 30):
        rows.append(("c1", "Ruta Nacional", 5000.0, gx, 0))
    con.executemany("INSERT INTO joined_roads VALUES (?, ?, ?, ?, ?)", rows)
    con.execute(_core_roads_sql("joined_roads"))
    kept = con.execute(
        "SELECT street_name, COUNT(*), SUM(adj_len_m) FROM core_roads "
        "GROUP BY street_name ORDER BY street_name"
    ).fetchall()
    assert kept == [("Edge", 1, 150.0), ("Main", 3, 600.0), ("Oak", 3, 600.0)]


def test_core_roads_single_street_dense_cells_active():
    import duckdb

    from extract_overture import _core_roads_sql

    con = duckdb.connect()
    con.execute(
        "CREATE TEMP TABLE joined_roads "
        "(city_id VARCHAR, street_name VARCHAR, adj_len_m DOUBLE, gx BIGINT, gy BIGINT)"
    )
    # One main street split into 3 short segments in a cell (small town):
    # active via segment density, so it and its buffer survive.
    rows = [("c1", "Main", 80.0, 0, 0)] * 3 + [("c1", "Main", 80.0, 2, 0)]
    con.executemany("INSERT INTO joined_roads VALUES (?, ?, ?, ?, ?)", rows)
    con.execute(_core_roads_sql("joined_roads"))
    assert con.execute("SELECT COUNT(*) FROM core_roads").fetchone()[0] == 4


def test_dbscan_labels_clusters_and_noise():
    import numpy as np

    from pilot_core_compare import dbscan_labels

    # Dense cluster around origin, sparse rural points far away.
    xy = np.array([[0, 0], [50, 0], [0, 50], [50, 50], [25, 25],
                   [5000, 0], [9000, 0]], dtype=float)
    labels = dbscan_labels(xy, np.ones(len(xy)), eps=100, min_samples=3)
    assert len({labels[i] for i in range(5)}) == 1 and labels[0] >= 0
    assert labels[5] == -1 and labels[6] == -1
    # Weighted duplicates count toward min_samples.
    labels = dbscan_labels(xy[:2], np.array([3.0, 1.0]), eps=100, min_samples=3)
    assert labels[0] == labels[1] >= 0


def test_weighted_core_mask_buildings_rescue_borderline_cells():
    import pandas as pd

    from pilot_core_compare import rescue_mask, weighted_mask

    # One city at lat 0 (gx/gy are plain 250m cells of lon/lat * 111320).
    # Cell (0,0): 2 segments, no buildings (soft-grid active).
    # Cell (10,0): 1 segment, 60 buildings (borderline, building-validated).
    # Cell (20,0): 1 segment, no buildings (rural, dropped).
    df = pd.DataFrame({
        "city_id": ["c1"] * 4,
        "city_lat": [0.0] * 4,
        "street_name": ["A", "B", "C", "D"],
        "gx": [0, 0, 10, 20],
        "gy": [0, 0, 0, 0],
    })
    bldg = pd.DataFrame({
        "city_id": ["c1"] * 60,
        "lon": [(10 * 250 + 10) / 111320.0] * 60,
        "lat": [10 / 111320.0] * 60,
    })
    assert rescue_mask(df, bldg, bldg_min=20).tolist() == [True, True, True, False]
    # 50/50 weighting at threshold 0.34: 2-seg cell scores 1/3 (just under),
    # so it needs a few buildings; the 60-building cell scores 2/3.
    assert weighted_mask(df, bldg, 0.5, 0.34).tolist() == [False, False, True, False]
    # Street-heavy weighting keeps the 2-seg cell, drops the rural one.
    assert weighted_mask(df, bldg, 0.7, 0.34).tolist() == [True, True, True, False]


def test_vast_territory_thresholds():
    from extract_overture import VAST_BUILT_SHARE_PCT, VAST_MUNI_AREA_KM2

    assert VAST_MUNI_AREA_KM2 == 25_000.0
    assert VAST_BUILT_SHARE_PCT == 0.2


def test_core_roads_soft_grid_two_segment_cell_active():
    import duckdb

    from extract_overture import _core_roads_sql

    con = duckdb.connect()
    con.execute(
        "CREATE TEMP TABLE joined_roads "
        "(city_id VARCHAR, street_name VARCHAR, adj_len_m DOUBLE, gx BIGINT, gy BIGINT)"
    )
    rows = [
        # One street, 2 segments in a cell: soft-grid active.
        ("c1", "Main", 100.0, 0, 0),
        ("c1", "Main", 100.0, 0, 0),
        # Buffer: 2 cells away, kept.
        ("c1", "Edge", 100.0, 2, 0),
        # Rural: single segment per cell far away, dropped.
        ("c1", "Ruta", 5000.0, 10, 0),
        ("c1", "Ruta", 5000.0, 11, 0),
    ]
    con.executemany("INSERT INTO joined_roads VALUES (?, ?, ?, ?, ?)", rows)
    con.execute(_core_roads_sql("joined_roads"))
    kept = con.execute(
        "SELECT street_name, COUNT(*) FROM core_roads "
        "GROUP BY street_name ORDER BY street_name"
    ).fetchall()
    assert kept == [("Edge", 1), ("Main", 2)]


def test_fallback_union_rescues_only_below_threshold_cities():
    import numpy as np
    import pandas as pd

    from urban_core import fallback_union_mask

    # City a: 25 grid names (survives grid, building core must NOT add).
    # City b: 3 grid names (falls back to grid union building core).
    rows = []
    for i in range(25):
        rows.append(("a", f"A{i}"))
    rows.append(("a", "A-rural"))
    for i in range(3):
        rows.append(("b", f"B{i}"))
    rows.append(("b", "B-rural"))
    rows.append(("b", "B-far"))
    df = pd.DataFrame(rows, columns=["city_id", "street_name"])
    grid_keep = np.array([True] * 25 + [False] + [True] * 3 + [False, False])
    bldg_keep = np.array([False] * 25 + [True] + [False] * 3 + [True, False])
    keep = fallback_union_mask(df, grid_keep, bldg_keep, min_names=20)
    assert keep.tolist() == [True] * 25 + [False] + [True] * 4 + [False]


def test_building_core_mask_keeps_segments_near_dense_buildings():
    import numpy as np
    import pandas as pd

    from urban_core import building_core_mask

    # 200 buildings in a tight cluster at lon/lat 0; one segment at the
    # cluster, one 5km away.
    bldg = pd.DataFrame({
        "city_id": ["c1"] * 200,
        "lon": np.linspace(0, 0.001, 200),
        "lat": np.linspace(0, 0.001, 200),
    })
    segs = pd.DataFrame({
        "city_id": ["c1", "c1"],
        "city_lat": [0.0, 0.0],
        "mid_lon": [0.0005, 0.05],
        "mid_lat": [0.0005, 0.0],
    })
    assert building_core_mask(segs, bldg).tolist() == [True, False]
    # No buildings at all -> nothing kept (grid result stands upstream).
    empty = bldg.iloc[0:0]
    assert building_core_mask(segs, empty).tolist() == [False, False]
