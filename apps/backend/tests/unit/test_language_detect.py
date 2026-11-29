import pytest

from app.services.language import chat_language_instruction
from app.services.language_detect import detect_language
from app.services.summaries import SUMMARISE_ANYTHING, _webpage_system_prompt
from app.services.pdf_summaries import pdf_system_prompt

SOURCES = {
    "en": "Spaced repetition is a study method that reviews material at increasing intervals. You test yourself and the memory gets stronger with every review.",
    "de": "Verteiltes Wiederholen ist eine Lernmethode, bei der man den Stoff in wachsenden Abständen wiederholt. Man fragt sich selbst ab und die Erinnerung wird stärker.",
    "fr": "La répétition espacée est une méthode de travail qui consiste à revoir une leçon à des intervalles de plus en plus longs. Il est utile pour la mémoire des élèves.",
    "es": "La repetición espaciada es un método de estudio que consiste en repasar el material en intervalos cada vez más largos. Es muy útil para la memoria de los alumnos.",
    "it": "La ripetizione dilazionata è un metodo di studio che consiste nel ripassare il materiale a intervalli sempre più lunghi. È molto utile per la memoria degli studenti.",
    "pt": "A repetição espaçada é um método de estudo que consiste em rever o material em intervalos cada vez maiores. Isso é muito útil para a memória dos alunos.",
    "nl": "Gespreide herhaling is een studiemethode waarbij je de stof met steeds grotere tussenpozen herhaalt. Het is niet moeilijk en het helpt je geheugen op de lange termijn.",
    "tr": "Aralıklı tekrar, bir konuyu giderek artan aralıklarla gözden geçirmeye dayanan bir çalışma yöntemidir ve bu yöntem hafıza için çok yararlı olarak bilinir.",
    "id": "Pengulangan berjarak adalah metode belajar yang mengulang materi dengan jeda yang semakin panjang. Ini tidak sulit dan sangat berguna untuk daya ingat kita.",
    "ar": "التكرار المتباعد طريقة للمذاكرة تعتمد على مراجعة المعلومة على فترات متزايدة. اختبار نفسك أفضل من إعادة قراءة نفس الملاحظات.",
    "ru": "Интервальное повторение это метод учёбы, при котором материал повторяют через всё более длинные промежутки времени. Это очень полезный способ для памяти.",
    "he": "חזרה מרווחת היא שיטת למידה שבה חוזרים על החומר במרווחים הולכים וגדלים, וזה עוזר מאוד לזיכרון לאורך זמן.",
    "ja": "分散学習は、間隔を少しずつ広げながら復習する勉強法です。自分でテストすることで記憶がより強くなります。何度も読み返すより効果的です。",
    "zh": "间隔重复是一种按照逐渐拉长的间隔来复习内容的学习方法。主动回忆比反复阅读笔记更加有效，也能让记忆保持得更久，这是很多研究都支持的结论。",
    "ko": "간격 반복은 점점 길어지는 간격으로 내용을 복습하는 학습 방법입니다. 스스로 시험을 보면 기억이 더 강해집니다.",
}


@pytest.mark.parametrize(("code", "text"), SOURCES.items())
def test_detects_the_language_of_a_source(code, text):
    assert detect_language(text) == code


def test_casual_filler_in_english_is_still_english():
    assert detect_language("okay so um hi guys, can you hear me? here we go, here we go again. thanks so much, see you, bye. " * 3) == "en"


@pytest.mark.parametrize("text", [
    None, "", "12:30 45% $99", "OK", "[Page 1] https://example.com/a/b/c",
    "Kubernetes Docker Terraform Ansible Prometheus Grafana Jenkins Helm Istio Envoy " * 3,  # names only
    "این یک روش مطالعه است که مطالب را در فاصله‌های زمانی مرور می‌کند و بسیار مفید است پس چرا نه",  # Persian
])
def test_says_nothing_when_unsure(text):
    assert detect_language(text) is None


def test_timestamps_and_a_few_english_names_do_not_hide_arabic():
    text = " ".join(f"[0:{n:02d}] النهارده هنتكلم عن Docker وازاي نستخدمه في المشروع" for n in range(20))
    assert detect_language(text) == "ar"


@pytest.mark.parametrize(("question", "language"), [
    ("What schedule does it recommend?", "English"),
    ("ما هو الجدول المقترح؟", "Arabic"),
    ("Welchen Plan empfiehlt der Text und warum?", "German"),
    ("Quel est le programme que le texte propose pour les élèves ?", "French"),
])
def test_a_chat_answers_in_the_language_of_the_question(question, language):
    other = SOURCES["ar"] if language != "Arabic" else SOURCES["en"]
    rule = chat_language_instruction(None, question, source_kind="webpage", source_text=other)
    assert f"Reply entirely in {language}, even when the page is in another language." in rule


@pytest.mark.parametrize("question", ["ok", "👍", "thanks!", "Docker?"])
def test_a_message_too_short_to_tell_falls_back_to_the_sources_language(question):
    rule = chat_language_instruction(None, question, source_kind="transcript", source_text=SOURCES["en"])
    assert "Reply in the language of the user's latest message" in rule
    assert "reply in English, the transcript's language" in rule


def test_the_chosen_language_still_wins_in_chat():
    rule = chat_language_instruction("ar", "What is this?", source_kind="pdf", source_text=SOURCES["en"])
    assert "Respond entirely in Arabic" in rule and "latest message" not in rule


@pytest.mark.parametrize("prompt", [
    _webpage_system_prompt("detailed", None, source_language="en"),
    _webpage_system_prompt("quick", None, source_language="en"),
    _webpage_system_prompt("detailed", None, selected=True, source_language="en"),
    pdf_system_prompt("detailed", None, "en"),
])
def test_every_page_and_pdf_summary_names_the_language_and_never_refuses(prompt):
    assert "Respond entirely in English." in prompt
    assert SUMMARISE_ANYTHING in prompt


@pytest.mark.parametrize("message", ["thanks!", "ok", "👍"])
def test_a_short_follow_up_keeps_the_language_the_user_has_been_using(message):
    rule = chat_language_instruction(None, message, source_kind="webpage", source_text=SOURCES["ar"],
                                     earlier_questions=("What schedule does it recommend?",))
    assert "reply in English, the language they have been using" in rule
    assert "Arabic" not in rule
