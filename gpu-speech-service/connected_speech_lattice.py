"""
connected_speech_lattice.py

Exhaustive Tier-1A (35 discrete WFST connected-speech & positional allophony rules)
+ Tier-1B (Utterance-level multi-accent profile locking: US / UK / AU)
+ Bounded 2-rule composition + Cross-word boundary coupling (Rule 20 yod-coalescence / Rule 9 degemination)
+ Vietnamese L2 False-Negative Guardrails for Mandy 2027 Pronunciation Engine.

v2.2 Fixes (QC-Patched):
  - Normalized eSpeak-ng composite / reduced tokens (`iə`, `aɪə`, `aʊə`, `aɪɚ`, `aʊɚ`, `ᵻ`,
    spurious coda `/h/` in `yeah`, eSpeak-emitted `ʔ` -> `t`) BEFORE forced alignment & lattice.
  - Added compound rhotic & reduced-vowel allophone equivalences (`ɔːɹ`, `oːɹ`, `ɑːɹ`, `ɛɹ`,
    `ɪɹ`, `ʊɹ`, `ə↔ɐ`, `i↔iː`, `ᵻ↔ɪ`, `ʔ↔t`) plus accent-aware equivalences (US cot-caught &
    Mary-marry-merry; non-rhotic UK/AU centering diphthongs & AU accent vowel shifts).
  - Removed HFL collisions (`{æ, ɛ}` from `AU_ACCENT_LFL_PAIRS`, global diphthong monophthongization
    from `ALLOPHONE_EQUIV`, `ʔ` NEUTRAL loophole, and non-suffix root `-ing` words from `R35_ing_alveolar`).
  - Added Stratum-1 zero-penalty `HETERONYM_AND_VARIANT_LEXICON` (`live`, `read`, `use`/`uses`,
    `route`, `schedule`, `close`, `lead`, `minute`, `often`, `either`, `neither`, `data`, etc.).
  - Expanded `SYNCOPE_LEXICON` (`vegetables`, `definitely`, `usually`, `similar`, `necessary`,
    `basically`, `favorite`, `especially`, `generally`, `really`, etc.) and `WEAK_FORM_LEXICON`
    (`our`, `your`, `a`).
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Set, Tuple

# ============================================================================
# VOCAB-SAFE NORMALIZATION & PHONEME SETS (Brown 1988; Catford 1987)
# ============================================================================

OOV_REMAP_US: Dict[str, List[str]] = {
    "ən": ["ə", "n"],
    "m̩": ["ə", "m"],
    "ɝ": ["ɜː", "ɹ"],
    "iə": ["i", "ə"],
    "aɪə": ["aɪ", "ə"],
    "aʊə": ["aʊ", "ə"],
    "aɪɚ": ["aɪ", "ɚ"],
    "aʊɚ": ["aʊ", "ɚ"],
    "ᵻ": ["ɪ"],
}
OOV_REMAP_NON_RHOTIC: Dict[str, List[str]] = {
    "ən": ["ə", "n"],
    "m̩": ["ə", "m"],
    "ɝ": ["ɜː"],
    "iə": ["ɪ", "ə"],
    "aɪə": ["aɪ", "ə"],
    "aʊə": ["aʊ", "ə"],
    "aɪɚ": ["aɪ", "ə"],
    "aʊɚ": ["aʊ", "ə"],
    "ᵻ": ["ɪ"],
}

ESPEAK_WORD_FIXUP_US: Dict[str, List[str]] = {
    "yeah": ["j", "æ"],
    "gonna": ["ɡ", "ʌ", "n", "ə"],
    "wanna": ["w", "ɑː", "n", "ə"],
    "gotta": ["ɡ", "ɑː", "ɾ", "ə"],
    "kinda": ["k", "aɪ", "n", "d", "ə"],
    "sorta": ["s", "ɔːɹ", "ɾ", "ə"],
}
ESPEAK_WORD_FIXUP_NON_RHOTIC: Dict[str, List[str]] = {
    "yeah": ["j", "ɛ", "ə"],
    "gonna": ["ɡ", "ɒ", "n", "ə"],
    "wanna": ["w", "ɒ", "n", "ə"],
    "gotta": ["ɡ", "ɒ", "t", "ə"],
    "kinda": ["k", "aɪ", "n", "d", "ə"],
    "sorta": ["s", "ɔː", "t", "ə"],
}

COMPOUND_RHOTIC_EQUIV: Dict[Tuple[str, str], List[str]] = {
    ("ɑː", "ɹ"): ["ɑːɹ", "ɑɹ"],
    ("ɑ", "ɹ"): ["ɑːɹ", "ɑɹ"],
    ("ɛ", "ɹ"): ["ɛɹ", "eɪ", "æ"],
    ("e", "ɹ"): ["ɛɹ", "eɪ", "æ"],
    ("eɪ", "ɹ"): ["ɛɹ", "ɛ", "æ"],
    ("æ", "ɹ"): ["ɛɹ", "ɛ", "eɪ"],
    ("ɪ", "ɹ"): ["ɪɹ", "iː", "i"],
    ("i", "ɹ"): ["ɪɹ", "ɪ", "iː"],
    ("iː", "ɹ"): ["ɪɹ", "ɪ", "i"],
    ("ʊ", "ɹ"): ["ʊɹ", "ɚ", "ɔːɹ"],
    ("ɔː", "ɹ"): ["ɔːɹ", "oːɹ", "ɔɹ"],
    ("ɔ", "ɹ"): ["ɔːɹ", "oːɹ", "ɔɹ"],
}

HFL_CONSONANTS: Set[str] = {
    "p", "b", "m", "n", "l", "r", "ɹ", "f", "h", "t", "d", "k", "g", "ɡ", "s", "z", "v", "w", "ʃ",
}

HFL_VOWELS: Set[str] = {
    "iː", "i", "ɪ", "e", "ɛ", "æ", "ʌ", "ɑː", "ɑ", "ɒ", "ɔː", "ɔ", "ɜː", "ɜ", "eɪ", "aɪ", "aʊ", "oʊ", "əʊ", "ɔɪ",
}

LFL_CONTRAST_PAIRS = {
    frozenset({"θ", "ð"}),
    frozenset({"f", "θ"}),
    frozenset({"s", "θ"}),
    frozenset({"t", "θ"}),
    frozenset({"v", "ð"}),
    frozenset({"d", "ð"}),
    frozenset({"ð", "z"}),
    frozenset({"v", "z"}),
    frozenset({"ŋ", "ŋg"}),
    frozenset({"ʃ", "ʒ"}),
    frozenset({"ʊ", "uː"}),
    frozenset({"ʊ", "u"}),
    frozenset({"ɔː", "ɑː"}),
    frozenset({"ɔ", "ɑː"}),
    frozenset({"ɔː", "ɑ"}),
    frozenset({"ɔ", "ɑ"}),
    frozenset({"ɒ", "ɑː"}),
    frozenset({"ɒ", "ɑ"}),
    frozenset({"ɒ", "ɔː"}),
    frozenset({"ɒ", "ɔ"}),
    frozenset({"iː", "i"}),
    frozenset({"ə", "ɐ"}),
    frozenset({"ʌ", "ɐ"}),
    frozenset({"ɪ", "ᵻ"}),
    frozenset({"ə", "ᵻ"}),
    frozenset({"oʊ", "əʊ"}),
    frozenset({"oʊ", "o"}),
    frozenset({"əʊ", "o"}),
    # Cross-dialect native US/GB/AU THOUGHT/LOT/STRUT correspondences (safe for VI L1):
    frozenset({"ɔː", "oʊ"}),
    frozenset({"ɔ", "oʊ"}),
    frozenset({"ɔ", "ʌ"}),
    frozenset({"ɔː", "ʌ"}),
    frozenset({"ɒ", "ʌ"}),
    # Unstressed eSpeak `i` (happY / weak `the` / prevocalic `experience`) <-> `ɪ` (stressed `iː<->ɪ` stays strictly HFL!):
    frozenset({"i", "ɪ"}),
    # Australian/Estuary FLEECE onglide diphthongization (`iː->eɪ`, `i->eɪ`; <1% on VI L1, 41x on en-AU):
    frozenset({"iː", "eɪ"}),
    frozenset({"i", "eɪ"}),
}

AU_ACCENT_LFL_PAIRS = {
    frozenset({"oʊ", "aʊ"}),
    frozenset({"əʊ", "aʊ"}),
    frozenset({"eɪ", "aɪ"}),
    frozenset({"aɪ", "ɔɪ"}),
    frozenset({"ɑː", "ʌ"}),
    frozenset({"ɑ", "ʌ"}),
    # Australian FLEECE onglide diphthongization (distinct from VI HFL /iː-ɪ/ which stays HFL):
    frozenset({"iː", "eɪ"}),
    frozenset({"i", "eɪ"}),
}

# Unstressed function words where rapid connected speech naturally elides coda /t, d, n, l/.
# NEVER includes content words or word-final sibilants/fricatives (/s, z, ʃ, tʃ, dʒ/) to preserve VI L1 recall.
FAST_SPEECH_FUNCTION_ELISION_WORDS: Set[str] = {
    "that", "it", "just", "but", "not", "what", "don't", "want", "all",
    "like", "and", "can't", "didn't", "won't", "wouldn't", "couldn't", "shouldn't",
}
FAST_SPEECH_ELIDABLE_CODAS: Set[str] = {"t", "d", "n", "l"}

HFL_CONTRAST_PAIRS = {
    frozenset({"p", "b"}),
    frozenset({"t", "d"}),
    frozenset({"k", "ɡ"}),
    frozenset({"k", "g"}),
    frozenset({"l", "r"}),
    frozenset({"l", "ɹ"}),
    frozenset({"l", "n"}),
    frozenset({"f", "s"}),
    frozenset({"f", "h"}),
    frozenset({"s", "h"}),
    frozenset({"s", "ʃ"}),
    frozenset({"ʃ", "h"}),
    frozenset({"iː", "ɪ"}),
    frozenset({"e", "æ"}),
    frozenset({"ɛ", "æ"}),
    frozenset({"æ", "ʌ"}),
}

VOWEL_CHARS = set("aeiouɪɛæʌɑɒɔʊəɜɚɝɐᵻ")
APPROXIMANTS = {"j", "w", "r", "ɹ", "l", "h"}
HIGH_FREQ_W_ELISION_WORDS = {"next", "just", "last", "first", "most", "past", "best"}
ELISION_C1_ALLOWED = {"s", "f", "k", "p", "n", "l", "ʃ", "tʃ", "dʒ", "z", "v"}
BILABIALS = {"p", "b", "m"}
VELARS = {"k", "g", "ɡ"}
ALVEOLAR_TRIGGERS = {"n", "l", "s", "z", "t", "d"}

# ============================================================================
# CLOSED-CLASS LEXICONS (ZERO OOV TOKENS)
# ============================================================================

NEGATIVE_CLITICS: Set[str] = {
    "don't", "can't", "didn't", "won't", "wouldn't", "shouldn't",
    "couldn't", "isn't", "wasn't", "aren't", "weren't", "haven't",
    "hasn't", "hadn't", "mustn't", "doesn't",
}

H_DROP_FUNCTION_WORDS: Set[str] = {"he", "him", "his", "her", "have", "has", "had"}
DH_ELISION_WORDS: Set[str] = {"the", "this", "that", "them", "there"}

POST_NASAL_T_LEXICON: Dict[str, List[str]] = {
    "twenty": ["t", "w", "ɛ", "n", "i"],
    "center": ["s", "ɛ", "n", "ɚ"],
    "centre": ["s", "ɛ", "n", "ɚ"],
    "internet": ["ɪ", "n", "ɚ", "n", "ɛ", "t"],
    "interview": ["ɪ", "n", "ɚ", "v", "j", "uː"],
    "wanted": ["w", "ɑ", "n", "ɪ", "d"],
    "international": ["ɪ", "n", "ɚ", "n", "æ", "ʃ", "ə", "n", "əl"],
}

HETERONYM_AND_VARIANT_LEXICON: Dict[str, List[List[str]]] = {
    "live": [["l", "ɪ", "v"], ["l", "aɪ", "v"]],
    "lives": [["l", "ɪ", "v", "z"], ["l", "aɪ", "v", "z"]],
    "read": [["ɹ", "iː", "d"], ["ɹ", "ɛ", "d"]],
    "use": [["j", "uː", "z"], ["j", "uː", "s"]],
    "uses": [["j", "uː", "z", "ɪ", "z"], ["j", "uː", "s", "ɪ", "z"]],
    "close": [["k", "l", "oʊ", "s"], ["k", "l", "oʊ", "z"]],
    "lead": [["l", "iː", "d"], ["l", "ɛ", "d"]],
    "route": [["ɹ", "uː", "t"], ["ɹ", "aʊ", "t"]],
    "routes": [["ɹ", "uː", "t", "s"], ["ɹ", "aʊ", "t", "s"]],
    "schedule": [["s", "k", "ɛ", "dʒ", "əl"], ["s", "k", "ɛ", "dʒ", "uː", "l"], ["ʃ", "ɛ", "dʒ", "uː", "l"], ["ʃ", "ɛ", "dʒ", "əl"]],
    "schedules": [["s", "k", "ɛ", "dʒ", "əl", "z"], ["ʃ", "ɛ", "dʒ", "əl", "z"]],
    "often": [["ɔː", "f", "ə", "n"], ["ɑː", "f", "ə", "n"], ["ɔː", "f", "t", "ə", "n"], ["ɒ", "f", "ə", "n"]],
    "either": [["iː", "ð", "ɚ"], ["aɪ", "ð", "ɚ"], ["iː", "ð", "ə"], ["aɪ", "ð", "ə"]],
    "neither": [["n", "iː", "ð", "ɚ"], ["n", "aɪ", "ð", "ɚ"], ["n", "iː", "ð", "ə"], ["n", "aɪ", "ð", "ə"]],
    "data": [["d", "eɪ", "ɾ", "ə"], ["d", "eɪ", "t", "ə"], ["d", "æ", "ɾ", "ə"], ["d", "ɑː", "t", "ə"]],
    "minute": [["m", "ɪ", "n", "ɪ", "t"], ["m", "ɪ", "n", "ə", "t"], ["m", "aɪ", "n", "j", "uː", "t"]],
    "present": [["p", "ɹ", "ɛ", "z", "ə", "n", "t"], ["p", "ɹ", "ɪ", "z", "ɛ", "n", "t"]],
    "record": [["ɹ", "ɛ", "k", "ɚ", "d"], ["ɹ", "ɪ", "k", "ɔːɹ", "d"], ["ɹ", "ɪ", "k", "ɔː", "d"]],
    "project": [["p", "ɹ", "ɑː", "dʒ", "ɛ", "k", "t"], ["p", "ɹ", "ə", "dʒ", "ɛ", "k", "t"]],
    "content": [["k", "ɑː", "n", "t", "ɛ", "n", "t"], ["k", "ə", "n", "t", "ɛ", "n", "t"]],
    "object": [["ɑː", "b", "dʒ", "ɛ", "k", "t"], ["ə", "b", "dʒ", "ɛ", "k", "t"]],
    "separate": [["s", "ɛ", "p", "ɹ", "ə", "t"], ["s", "ɛ", "p", "ə", "ɹ", "eɪ", "t"]],
    "wind": [["w", "ɪ", "n", "d"], ["w", "aɪ", "n", "d"]],
    "tear": [["t", "ɪɹ"], ["t", "ɛɹ"], ["t", "ɪ", "ə"], ["t", "ɛ", "ə"]],
    "bow": [["b", "oʊ"], ["b", "aʊ"]],
    "row": [["ɹ", "oʊ"], ["ɹ", "aʊ"]],
    "direct": [["d", "ə", "ɹ", "ɛ", "k", "t"], ["d", "aɪ", "ɹ", "ɛ", "k", "t"]],
    "economic": [["ɛ", "k", "ə", "n", "ɑː", "m", "ɪ", "k"], ["iː", "k", "ə", "n", "ɑː", "m", "ɪ", "k"]],
    "process": [["p", "ɹ", "ɑː", "s", "ɛ", "s"], ["p", "ɹ", "oʊ", "s", "ɛ", "s"]],
    "yeah": [["j", "æ"], ["j", "ɛ"], ["j", "ɛ", "ə"]],
}

SYNCOPE_LEXICON: Dict[str, List[List[str]]] = {
    "camera": [["k", "æ", "m", "ɹ", "ə"]],
    "family": [["f", "æ", "m", "l", "i"]],
    "chocolate": [["tʃ", "ɑ", "k", "l", "ə", "t"], ["tʃ", "ɒ", "k", "l", "ə", "t"]],
    "different": [["d", "ɪ", "f", "ɹ", "ə", "n", "t"]],
    "general": [["dʒ", "ɛ", "n", "ɹ", "əl"], ["dʒ", "ɛ", "n", "ɹ", "ə", "l"]],
    "generally": [["dʒ", "ɛ", "n", "ɹ", "ə", "l", "i"]],
    "interesting": [["ɪ", "n", "t", "ɹ", "ə", "s", "t", "ɪ", "ŋ"], ["ɪ", "n", "tʃ", "ɹ", "ə", "s", "t", "ɪ", "ŋ"]],
    "comfortable": [["k", "ʌ", "m", "f", "t", "ə", "b", "əl"], ["k", "ʌ", "m", "f", "t", "ɚ", "b", "əl"]],
    "vegetable": [["v", "ɛ", "dʒ", "t", "ə", "b", "əl"]],
    "vegetables": [["v", "ɛ", "dʒ", "t", "ə", "b", "əl", "z"]],
    "definitely": [["d", "ɛ", "f", "ɪ", "n", "l", "i"], ["d", "ɛ", "f", "n", "ə", "t", "l", "i"], ["d", "ɛ", "f", "ə", "n", "ə", "l", "i"]],
    "usually": [["j", "uː", "ʒ", "ə", "l", "i"], ["j", "uː", "ʒ", "l", "i"]],
    "similar": [["s", "ɪ", "m", "l", "ɚ"], ["s", "ɪ", "m", "l", "ə"]],
    "necessary": [["n", "ɛ", "s", "s", "ɛ", "ɹ", "i"], ["n", "ɛ", "s", "ə", "s", "ɹ", "i"]],
    "basically": [["b", "eɪ", "s", "ɪ", "k", "l", "i"]],
    "especially": [["ɪ", "s", "p", "ɛ", "ʃ", "l", "i"], ["ə", "s", "p", "ɛ", "ʃ", "ə", "l", "i"]],
    "specifically": [["s", "p", "ə", "s", "ɪ", "f", "ɪ", "k", "l", "i"]],
    "naturally": [["n", "æ", "tʃ", "ɹ", "ə", "l", "i"]],
    "normally": [["n", "ɔːɹ", "m", "l", "i"], ["n", "ɔː", "m", "l", "i"]],
    "totally": [["t", "oʊ", "ɾ", "l", "i"], ["t", "oʊ", "t", "l", "i"]],
    "favorite": [["f", "eɪ", "v", "ɹ", "ɪ", "t"], ["f", "eɪ", "v", "ɹ", "ə", "t"]],
    "favourite": [["f", "eɪ", "v", "ɹ", "ɪ", "t"], ["f", "eɪ", "v", "ɹ", "ə", "t"]],
    "really": [["ɹ", "ɪ", "l", "i"], ["ɹ", "iː", "l", "i"], ["ɹ", "i", "ə", "l", "i"]],
    "history": [["h", "ɪ", "s", "t", "ɹ", "i"]],
    "memory": [["m", "ɛ", "m", "ɹ", "i"]],
    "every": [["ɛ", "v", "ɹ", "i"]],
    "everything": [["ɛ", "v", "ɹ", "i", "θ", "ɪ", "ŋ"]],
    "everyone": [["ɛ", "v", "ɹ", "i", "w", "ʌ", "n"]],
    "several": [["s", "ɛ", "v", "ɹ", "əl"], ["s", "ɛ", "v", "ɹ", "ə", "l"]],
    "actually": [["æ", "k", "ʃ", "ə", "l", "i"], ["æ", "k", "ʃ", "l", "i"], ["æ", "k", "tʃ", "ə", "l", "i"]],
    "literally": [["l", "ɪ", "t", "ɹ", "ə", "l", "i"], ["l", "ɪ", "ɾ", "ɹ", "ə", "l", "i"]],
    "finally": [["f", "aɪ", "n", "l", "i"]],
    "probably": [["p", "ɹ", "ɑ", "b", "l", "i"], ["p", "ɹ", "ɒ", "b", "l", "i"], ["p", "ɹ", "ɑ", "b", "i"]],
    "potato": [["p", "t", "eɪ", "t", "oʊ"], ["p", "t", "eɪ", "ɾ", "oʊ"]],
    "police": [["p", "l", "iː", "s"]],
    "suppose": [["s", "p", "oʊ", "z"]],
    "perhaps": [["p", "ɹ", "æ", "p", "s"]],
    "tonight": [["t", "n", "aɪ", "t"]],
}

INTERNAL_YOD_COALESCENCE_LEXICON: Dict[str, List[str]] = {
    "tuesday": ["tʃ", "uː", "z", "d", "eɪ"],
    "tune": ["tʃ", "uː", "n"],
    "due": ["dʒ", "uː"],
    "dune": ["dʒ", "uː", "n"],
    "educate": ["ɛ", "dʒ", "ʊ", "k", "eɪ", "t"],
    "education": ["ɛ", "dʒ", "ʊ", "k", "eɪ", "ʃ", "ə", "n"],
    "situation": ["s", "ɪ", "tʃ", "u", "eɪ", "ʃ", "ə", "n"],
    "graduate": ["ɡ", "ɹ", "æ", "dʒ", "u", "eɪ", "t"],
    "issue": ["ɪ", "ʃ", "uː"],
    "assume": ["ə", "ʃ", "uː", "m"],
    "resume": ["ɹ", "ɪ", "ʒ", "uː", "m"],
}

COMPLEX_CODA_MEDIAL_DROP: Dict[str, List[str]] = {
    "asked": ["æ", "s", "t"],
    "clothes": ["k", "l", "oʊ", "z"],
    "months": ["m", "ʌ", "n", "s"],
    "fifths": ["f", "ɪ", "f", "s"],
    "sixths": ["s", "ɪ", "k", "s"],
    "acts": ["æ", "k", "s"],
    "facts": ["f", "æ", "k", "s"],
}

RHOTIC_HAPLOLOGY_LEXICON: Dict[str, List[str]] = {
    "library": ["l", "aɪ", "b", "ɛ", "ɹ", "i"],
    "february": ["f", "ɛ", "b", "j", "u", "ɛ", "ɹ", "i"],
    "surprise": ["s", "ə", "p", "ɹ", "aɪ", "z"],
    "temperature": ["t", "ɛ", "m", "p", "ə", "tʃ", "ɚ"],
    "particularly": ["p", "ə", "t", "ɪ", "k", "j", "ə", "l", "i"],
    "governor": ["ɡ", "ʌ", "v", "ə", "n", "ɚ"],
}

FIXED_DEVOICING_BIGRAMS: Dict[Tuple[str, str], List[str]] = {
    ("have", "to"): ["h", "æ", "f"],
    ("has", "to"): ["h", "æ", "s"],
    ("used", "to"): ["j", "uː", "s", "t"],
    ("supposed", "to"): ["s", "ə", "p", "oʊ", "s", "t"],
    ("of", "course"): ["ə", "f"],
}

CASUAL_MULTIWORD_REDUCTIONS: Dict[Tuple[str, str], List[str]] = {
    ("going", "to"): ["ɡ", "ə", "n"],
    ("want", "to"): ["w", "ɑ", "n"],
    ("got", "to"): ["ɡ", "ɑ", "ɾ"],
    ("kind", "of"): ["k", "aɪ", "n"],
    ("sort", "of"): ["s", "ɔː", "ɾ"],
    ("out", "of"): ["aʊ", "ɾ"],
    ("let", "me"): ["l", "ɛ"],
    ("give", "me"): ["ɡ", "ɪ"],
}

RESONANT_SCHWA_EPENTHESIS: Dict[str, List[str]] = {
    "film": ["f", "ɪ", "l", "ə", "m"],
    "athlete": ["æ", "θ", "ə", "l", "iː", "t"],
    "real": ["ɹ", "iː", "ə", "l"],
    "feel": ["f", "iː", "ə", "l"],
    "fire": ["f", "aɪ", "ə", "ɹ"],
    "hour": ["aʊ", "ə", "ɹ"],
    "world": ["w", "ɜː", "ə", "l", "d"],
}

WEAK_FORM_LEXICON: Dict[str, List[List[str]]] = {
    "a": [["ə"], ["ɐ"], ["eɪ"]],
    "an": [["ə", "n"], ["n"]],
    "the": [["ð", "ə"], ["ð", "i"]],
    "and": [["ə", "n"], ["n"], ["ə", "n", "d"]],
    "but": [["b", "ə", "t"]],
    "or": [["ə"], ["ɚ"], ["ɔːɹ"], ["ɔː"]],
    "than": [["ð", "ə", "n"]],
    "that": [["ð", "ə", "t"]],
    "as": [["ə", "z"]],
    "of": [["ə", "v"], ["ə"]],
    "to": [["t", "ə"], ["t", "u"]],
    "for": [["f", "ə"], ["f", "ɚ"], ["f", "ɔːɹ"]],
    "from": [["f", "ɹ", "ə", "m"]],
    "at": [["ə", "t"]],
    "in": [["ɪ", "n"], ["ə", "n"]],
    "on": [["ɒ", "n"], ["ɑ", "n"], ["ɑː", "n"], ["ə", "n"]],
    "into": [["ɪ", "n", "t", "ə"]],
    "can": [["k", "ə", "n"], ["k", "n"]],
    "could": [["k", "ə", "d"]],
    "do": [["d", "ə"], ["d", "u"]],
    "does": [["d", "ə", "z"]],
    "have": [["h", "ə", "v"], ["ə", "v"], ["v"]],
    "has": [["h", "ə", "z"], ["ə", "z"], ["z"]],
    "had": [["h", "ə", "d"], ["ə", "d"], ["d"]],
    "am": [["ə", "m"], ["m"]],
    "is": [["ɪ", "z"], ["ə", "z"], ["z"], ["s"]],
    "it's": [["ɪ", "s"], ["ɪ", "z"], ["t", "s"]],
    "are": [["ə"], ["ɚ"], ["ɑːɹ"], ["ɑː"]],
    "was": [["w", "ə", "z"]],
    "were": [["w", "ə"], ["w", "ɚ"]],
    "been": [["b", "ɪ", "n"]],
    "would": [["w", "ə", "d"], ["ə", "d"]],
    "shall": [["ʃ", "ə", "l"], ["ʃ", "əl"]],
    "should": [["ʃ", "ə", "d"]],
    "must": [["m", "ə", "s", "t"], ["m", "ə", "s"]],
    "will": [["w", "ə", "l"], ["w", "əl"], ["l"]],
    "he": [["h", "i"], ["i"]],
    "she": [["ʃ", "i"]],
    "we": [["w", "i"]],
    "you": [["j", "ə"], ["j", "u"]],
    "him": [["ɪ", "m"], ["h", "ɪ", "m"]],
    "her": [["h", "ə"], ["h", "ɚ"], ["ə"], ["ɚ"]],
    "us": [["ə", "s"]],
    "them": [["ð", "ə", "m"], ["ə", "m"]],
    "his": [["ɪ", "z"], ["h", "ɪ", "z"]],
    "your": [["j", "ə"], ["j", "ɚ"], ["j", "ʊɹ"], ["j", "ɔːɹ"], ["j", "ɔː"]],
    "you're": [["j", "ɚ"], ["j", "ʊɹ"], ["j", "ɔːɹ"], ["j", "ɔː"], ["j", "ə"]],
    "our": [["ɑːɹ"], ["ɑ", "ɹ"], ["aʊ", "ɚ"], ["ɑː"], ["ɚ"]],
    "their": [["ð", "ə"], ["ð", "ɚ"], ["ð", "ɛɹ"]],
    "some": [["s", "ə", "m"]],
    "there": [["ð", "ə"], ["ð", "ɚ"], ["ð", "ɛɹ"]],
    "because": [["b", "ɪ", "k", "ə", "z"], ["k", "ə", "z"], ["b", "ə", "k", "ʌ", "z"]],
    "what": [["w", "ə", "t"]],
}

DISFLUENCY_FILLERS: Set[str] = {
    "um", "uh", "er", "erm", "ah", "hmm", "mm", "mhm", "uh-huh", "mm-hmm",
}

ALLOPHONE_EQUIV: Dict[str, List[str]] = {
    "ɔː": ["ɔː", "ɔ", "ɒ", "ɑː", "ɑ"],
    "ɔ": ["ɔ", "ɔː", "ɒ", "ɑː", "ɑ"],
    "ɒ": ["ɒ", "ɔ", "ɔː", "ɑː", "ɑ"],
    "ɑː": ["ɑː", "ɑ", "a", "ɒ"],
    "ɑ": ["ɑ", "ɑː", "a", "ɒ"],
    "iː": ["iː", "i"],
    "i": ["i", "iː"],
    "uː": ["uː", "u"],
    "u": ["u", "uː"],
    "ɜː": ["ɜː", "ɜ", "ɚ"],
    "ɚ": ["ɚ", "ɜː", "ə"],
    "ə": ["ə", "ɐ"],
    "ɐ": ["ɐ", "ə", "ʌ"],
    "ᵻ": ["ᵻ", "ɪ", "ə", "i"],
    "oʊ": ["oʊ", "o", "əʊ"],
    "əʊ": ["əʊ", "oʊ", "o"],
    "eɪ": ["eɪ"],
    "aɪ": ["aɪ"],
    "aʊ": ["aʊ"],
    "ɔɪ": ["ɔɪ"],
    "ɔːɹ": ["ɔːɹ", "oːɹ", "ɔɹ", "ɔː", "ɔ"],
    "oːɹ": ["oːɹ", "ɔːɹ", "ɔɹ", "ɔː", "ɔ"],
    "ɑːɹ": ["ɑːɹ", "ɑɹ", "ɑː", "ɑ"],
    "ɛɹ": ["ɛɹ", "ɛ", "eɪ", "æ"],
    "ɪɹ": ["ɪɹ", "ɪə", "ɪ", "iː", "i"],
    "ʊɹ": ["ʊɹ", "ʊə", "ʊ", "uː", "ɚ", "ɔːɹ"],
    "ɪə": ["ɪə", "ɪɹ", "ɪ", "iː", "i"],
    "ɛə": ["ɛə", "ɛɹ", "ɛ", "eɪ"],
    "ʊə": ["ʊə", "ʊɹ", "ʊ", "ɔː"],
    "r": ["r", "ɹ"],
    "ɹ": ["ɹ", "r"],
    "g": ["g", "ɡ"],
    "ɡ": ["ɡ", "g"],
    "ʔ": ["ʔ", "t", "ɾ"],
    "əl": ["əl", "l̩", "l"],
    "l̩": ["l̩", "əl", "l"],
    "n̩": ["n̩", "n"],
}


def normalize_to_vocab(tokens: Sequence[str], is_non_rhotic: bool = False) -> List[str]:
    remap = OOV_REMAP_NON_RHOTIC if is_non_rhotic else OOV_REMAP_US
    out: List[str] = []
    for tok in tokens:
        if tok in remap:
            out.extend(remap[tok])
        elif tok:
            out.append(tok)
    return out


def normalize_espeak_ipa(
    word_text: str,
    tokens: Sequence[str],
    accent_profile: str = "en-US",
) -> List[str]:
    is_non_rhotic = accent_profile in ("en-GB", "en-AU")
    w_clean = re.sub(r"[^a-z']", "", (word_text or "").lower())
    fixups = ESPEAK_WORD_FIXUP_NON_RHOTIC if is_non_rhotic else ESPEAK_WORD_FIXUP_US
    if w_clean in fixups:
        return list(fixups[w_clean])
    cleaned = [("t" if tok == "ʔ" else tok) for tok in tokens if tok]
    return normalize_to_vocab(cleaned, is_non_rhotic=is_non_rhotic)


def is_vowel_phone(ph: str) -> bool:
    return any(ch in VOWEL_CHARS for ch in (ph or ""))


def classify_contrast_pair_load(
    target_ipa: str,
    realized_ipa: Optional[str] = None,
    accent_profile: str = "en-US",
) -> str:
    t = (target_ipa or "").strip().lower()
    r = (realized_ipa or "").strip().lower()
    if t in ("ə", "ɚ", "ɐ", "ᵻ", "əl", "l̩", "n̩"):
        return "NEUTRAL"
    if t == "ʔ":
        if r in ("", "ʔ", "t", "ɾ"):
            return "LFL_ACCENT"
        return "HFL_CONSONANT"
    if t and r and t != r:
        pair = frozenset({t, r})
        if pair in HFL_CONTRAST_PAIRS:
            return "HFL_VOWEL" if is_vowel_phone(t) else "HFL_CONSONANT"
        if pair in LFL_CONTRAST_PAIRS:
            return "LFL_ACCENT"
        if accent_profile == "en-AU" and pair in AU_ACCENT_LFL_PAIRS:
            return "LFL_ACCENT"
    if t in ("θ", "ð", "ʒ"):
        return "LFL_ACCENT"
    if t in HFL_CONSONANTS:
        return "HFL_CONSONANT"
    if t in HFL_VOWELS:
        return "HFL_VOWEL"
    return "NEUTRAL"


@dataclass
class LatticeCandidate:
    tokens: List[str]
    margin_penalty: float = 0.0
    arc_penalty: float = 0.0
    rules_applied: List[str] = field(default_factory=list)
    is_weak_form: bool = False
    consume_next_onset: Optional[str] = None
    degeminated_with_next: bool = False


class ConnectedSpeechLatticeCompiler:
    def __init__(self, accent_profile: str = "en-US", register: str = "ielts_standard"):
        self.accent_profile = accent_profile
        self.register = register
        self.is_non_rhotic = accent_profile in ("en-GB", "en-AU")
        self.allows_flapping = accent_profile in ("en-US", "en-CA", "en-AU")
        self.allows_l_vocalization = accent_profile in ("en-GB", "en-AU")

    def build_word_candidates(
        self,
        word_text: str,
        canonical_ipa: Sequence[str],
        prev_word: Optional[str] = None,
        prev_ipa: Optional[Sequence[str]] = None,
        next_word: Optional[str] = None,
        next_ipa: Optional[Sequence[str]] = None,
        followed_by_pause: bool = False,
        is_phrase_final: bool = False,
        consumed_onset: Optional[str] = None,
    ) -> List[LatticeCandidate]:
        canon = normalize_espeak_ipa(word_text, canonical_ipa, accent_profile=self.accent_profile)
        if not canon:
            return []

        if consumed_onset and canon[0] == consumed_onset and len(canon) >= 2:
            canon_coupled = list(canon[1:])
        else:
            canon_coupled = list(canon)

        w_clean = re.sub(r"[^a-z']", "", (word_text or "").lower())
        next_clean = re.sub(r"[^a-z']", "", (next_word or "").lower()) if next_word else ""
        nxt_first = next_ipa[0] if (next_ipa and len(next_ipa) > 0 and not followed_by_pause) else None
        prev_last = prev_ipa[-1] if (prev_ipa and len(prev_ipa) > 0) else None

        stratum1: List[LatticeCandidate] = [
            LatticeCandidate(
                tokens=canon_coupled,
                margin_penalty=0.0,
                arc_penalty=0.0,
                rules_applied=["canonical_coupled" if consumed_onset else "canonical"],
                is_weak_form=False,
            )
        ]

        def add_s1(toks: List[str], m_pen: float, rule: str, wf: bool = False) -> None:
            norm = normalize_to_vocab(toks, is_non_rhotic=self.is_non_rhotic)
            if norm:
                stratum1.append(LatticeCandidate(tokens=norm, margin_penalty=m_pen, rules_applied=[rule], is_weak_form=wf))

        if w_clean in HETERONYM_AND_VARIANT_LEXICON:
            for var_seq in HETERONYM_AND_VARIANT_LEXICON[w_clean]:
                add_s1(list(var_seq), m_pen=0.0, rule="R00_heteronym_variant")

        if w_clean in WEAK_FORM_LEXICON and not is_phrase_final:
            for wf_seq in WEAK_FORM_LEXICON[w_clean]:
                add_s1(list(wf_seq), m_pen=0.15, rule="R30_weak_form", wf=True)

        if len(canon_coupled) >= 2 and canon_coupled[-2] == "ə":
            if canon_coupled[-1] == "l":
                add_s1(list(canon_coupled[:-2]) + ["əl"], m_pen=0.0, rule="R31_syllabic_l")
            elif canon_coupled[-1] == "n":
                add_s1(list(canon_coupled[:-2]) + ["n̩"], m_pen=0.0, rule="R31_syllabic_n")
        if canon_coupled[-1] == "əl":
            add_s1(list(canon_coupled[:-1]) + ["ə", "l"], m_pen=0.0, rule="R31_syllabic_l_split")
        if canon_coupled[-1] == "n̩":
            add_s1(list(canon_coupled[:-1]) + ["ə", "n"], m_pen=0.0, rule="R31_syllabic_n_split")

        if self.allows_flapping and w_clean in POST_NASAL_T_LEXICON:
            add_s1(list(POST_NASAL_T_LEXICON[w_clean]), m_pen=0.45, rule="R02_post_nasal_t")

        if w_clean in H_DROP_FUNCTION_WORDS and prev_last is not None and len(canon_coupled) >= 2 and canon_coupled[0] == "h":
            add_s1(list(canon_coupled[1:]), m_pen=0.35, rule="R05_func_h_drop", wf=True)

        if w_clean in SYNCOPE_LEXICON:
            for seq in SYNCOPE_LEXICON[w_clean]:
                add_s1(list(seq), m_pen=0.25, rule="R06_07_syncope")

        if w_clean in COMPLEX_CODA_MEDIAL_DROP:
            add_s1(list(COMPLEX_CODA_MEDIAL_DROP[w_clean]), m_pen=0.50, rule="R08_complex_coda_medial")

        if w_clean in DH_ELISION_WORDS and prev_last in ALVEOLAR_TRIGGERS and len(canon_coupled) >= 2 and canon_coupled[0] == "ð":
            add_s1(list(canon_coupled[1:]), m_pen=0.95, rule="R11_dh_elision", wf=True)

        if (w_clean, next_clean) in CASUAL_MULTIWORD_REDUCTIONS and not followed_by_pause:
            add_s1(list(CASUAL_MULTIWORD_REDUCTIONS[(w_clean, next_clean)]), m_pen=0.55, rule="R12_casual_merge", wf=True)

        if w_clean in RHOTIC_HAPLOLOGY_LEXICON:
            add_s1(list(RHOTIC_HAPLOLOGY_LEXICON[w_clean]), m_pen=0.40, rule="R13_rhotic_haplology")

        if w_clean in INTERNAL_YOD_COALESCENCE_LEXICON:
            add_s1(list(INTERNAL_YOD_COALESCENCE_LEXICON[w_clean]), m_pen=0.25, rule="R21_internal_yod")

        if len(canon_coupled) >= 3 and canon_coupled[0] == "s" and canon_coupled[1] == "t" and canon_coupled[2] in ("r", "ɹ"):
            add_s1(["ʃ"] + list(canon_coupled[1:]), m_pen=0.60, rule="R22_str_retraction")

        for idx in range(len(canon_coupled) - 1):
            if canon_coupled[idx] == "n" and canon_coupled[idx + 1] in VELARS:
                mut = list(canon_coupled)
                mut[idx] = "ŋ"
                add_s1(mut, m_pen=0.25, rule="R23_internal_velar_nasal")
                break

        for idx in range(len(canon_coupled) - 1):
            c_left, c_right = canon_coupled[idx], canon_coupled[idx + 1]
            if c_right in ("s", "θ", "ʃ", "f"):
                ep_map = {"n": "t", "l": "t", "m": "p", "ŋ": "k"}
                if c_left in ep_map:
                    mut = list(canon_coupled[: idx + 1]) + [ep_map[c_left]] + list(canon_coupled[idx + 1 :])
                    add_s1(mut, m_pen=0.30, rule="R28_epenthetic_stop")
                    break

        if w_clean in RESONANT_SCHWA_EPENTHESIS:
            add_s1(list(RESONANT_SCHWA_EPENTHESIS[w_clean]), m_pen=0.30, rule="R29_resonant_schwa")

        all_candidates: List[LatticeCandidate] = list(stratum1)
        for base in stratum1[:6]:
            seq = base.tokens
            if not seq:
                continue

            def add_s2(
                toks: List[str],
                m_pen: float,
                rule: str,
                wf: bool = False,
                consume_next: Optional[str] = None,
                degem: bool = False,
            ) -> None:
                norm = normalize_to_vocab(toks, is_non_rhotic=self.is_non_rhotic)
                if not norm:
                    return
                rules = [r for r in base.rules_applied if r not in ("canonical", "canonical_coupled")] + [rule]
                if len(rules) > 2:
                    return
                all_candidates.append(
                    LatticeCandidate(
                        tokens=norm,
                        margin_penalty=round(base.margin_penalty + m_pen, 3),
                        rules_applied=rules,
                        is_weak_form=base.is_weak_form or wf,
                        consume_next_onset=consume_next,
                        degeminated_with_next=degem,
                    )
                )

            if (
                len(seq) >= 3
                and seq[-1] in ("t", "d")
                and seq[-2] in ELISION_C1_ALLOWED
                and nxt_first is not None
                and not is_vowel_phone(nxt_first)
                and not followed_by_pause
            ):
                if nxt_first not in APPROXIMANTS:
                    add_s2(list(seq[:-1]), m_pen=0.55, rule="R01_cluster_td_elision")
                elif nxt_first == "w" and w_clean in HIGH_FREQ_W_ELISION_WORDS:
                    add_s2(list(seq[:-1]), m_pen=0.80, rule="R01_cluster_td_before_w")

            if (
                w_clean in NEGATIVE_CLITICS
                and len(seq) >= 2
                and seq[-1] == "t"
                and nxt_first is not None
                and not is_vowel_phone(nxt_first)
                and nxt_first != "h"
            ):
                add_s2(list(seq[:-1]), m_pen=0.35, rule="R03_neg_clitic_t_drop", wf=True)

            if w_clean == "of" and nxt_first is not None and not is_vowel_phone(nxt_first):
                add_s2(["ə"], m_pen=0.25, rule="R04_of_v_drop", wf=True)

            if nxt_first is not None and not is_vowel_phone(nxt_first) and seq[-1] == nxt_first and len(seq) >= 2:
                add_s2(list(seq[:-1]), m_pen=0.25, rule="R09_degemination", degem=True)

            if w_clean == "and" and nxt_first is not None and not is_vowel_phone(nxt_first):
                add_s2(["ə", "n"], m_pen=0.25, rule="R10_and_drop", wf=True)
            elif w_clean == "with" and nxt_first is not None and not is_vowel_phone(nxt_first):
                add_s2(["w", "ɪ"], m_pen=0.85, rule="R10_with_drop", wf=True)

            if nxt_first in BILABIALS and seq[-1] in ("t", "d", "n"):
                add_s2(list(seq[:-1]) + [{"t": "p", "d": "b", "n": "m"}[seq[-1]]], m_pen=0.35, rule="R14_assim_bilabial")

            if nxt_first in VELARS and seq[-1] in ("t", "d", "n"):
                add_s2(list(seq[:-1]) + [{"t": "k", "d": "ɡ", "n": "ŋ"}[seq[-1]]], m_pen=0.35, rule="R15_assim_velar")

            if nxt_first in ("ʃ", "j") and seq[-1] in ("s", "z"):
                add_s2(list(seq[:-1]) + [{"s": "ʃ", "z": "ʒ"}[seq[-1]]], m_pen=0.35, rule="R16_assim_sibilant")

            if nxt_first in ("n", "m") and seq[-1] in ("d", "t") and w_clean in ("good", "that", "bad"):
                add_s2(list(seq[:-1]) + [nxt_first], m_pen=0.80, rule="R17_plosive_to_nasal")

            if (w_clean, next_clean) in FIXED_DEVOICING_BIGRAMS and not followed_by_pause:
                add_s2(list(FIXED_DEVOICING_BIGRAMS[(w_clean, next_clean)]), m_pen=0.35, rule="R18_fixed_devoicing")

            if nxt_first == "j" and seq[-1] in ("t", "d", "s", "z"):
                yod_map = {"t": "tʃ", "d": "dʒ", "s": "ʃ", "z": "ʒ"}
                add_s2(list(seq[:-1]) + [yod_map[seq[-1]]], m_pen=0.30, rule="R20_yod_coalescence", consume_next="j")

            if self.is_non_rhotic and nxt_first is not None and is_vowel_phone(nxt_first):
                if w_clean.endswith(("r", "re")) and seq[-1] not in ("r", "ɹ"):
                    add_s2(list(seq) + ["ɹ"], m_pen=0.20, rule="R24_linking_r")
                elif seq[-1] in ("ə", "ɪə", "ɑː", "ɔː"):
                    add_s2(list(seq) + ["ɹ"], m_pen=0.45, rule="R25_intrusive_r")

            if nxt_first is not None and is_vowel_phone(nxt_first) and is_vowel_phone(seq[-1]):
                if seq[-1] in ("iː", "i", "ɪ", "eɪ", "aɪ", "ɔɪ"):
                    add_s2(list(seq) + ["j"], m_pen=0.30, rule="R26_glide_j")
                elif seq[-1] in ("uː", "u", "ʊ", "oʊ", "əʊ", "aʊ"):
                    add_s2(list(seq) + ["w"], m_pen=0.30, rule="R26_glide_w")

            if self.allows_flapping:
                for idx in range(1, len(seq) - 1):
                    if seq[idx] in ("t", "d") and (is_vowel_phone(seq[idx - 1]) or seq[idx - 1] in ("r", "ɹ", "n")) and is_vowel_phone(seq[idx + 1]):
                        mut = list(seq)
                        mut[idx] = "ɾ"
                        add_s2(mut, m_pen=0.20, rule="R32_internal_flap")
                        break
                if len(seq) >= 2 and seq[-1] in ("t", "d") and is_vowel_phone(seq[-2]) and nxt_first is not None and is_vowel_phone(nxt_first):
                    add_s2(list(seq[:-1]) + ["ɾ"], m_pen=0.20, rule="R32_crossword_flap")

            if len(seq) >= 2 and seq[-1] == "t" and nxt_first is not None and not is_vowel_phone(nxt_first) and not followed_by_pause:
                add_s2(list(seq[:-1]) + ["ʔ"], m_pen=0.95, rule="R33_preC_glottal_t")
            for idx in range(1, len(seq) - 1):
                if seq[idx] == "t" and seq[idx + 1] in ("n", "n̩"):
                    mut = list(seq)
                    mut[idx] = "ʔ"
                    add_s2(mut, m_pen=0.75, rule="R33_prenasal_glottal_t")
                    break

            if self.allows_l_vocalization and len(seq) >= 2 and seq[-1] == "l" and is_vowel_phone(seq[-2]):
                add_s2(list(seq[:-1]) + ["ʊ"], m_pen=1.10, rule="R34_l_vocalization")

            _NON_SUFFIX_ING = {
                "thing", "bring", "spring", "string", "sing", "ring", "king", "wing",
                "swing", "sting", "cling", "fling", "sling", "wring", "bling", "zing",
                "anything", "something", "nothing", "everything", "plaything", "offspring",
                "hamstring", "shoestring", "heartstring", "drawstring", "bowstring",
                "ceiling", "morning", "evening", "sibling", "darling", "sterling", "shilling",
            }
            _has_stem_vowel = any(is_vowel_phone(p) for p in seq[:-2])
            if (
                w_clean.endswith("ing")
                and w_clean not in _NON_SUFFIX_ING
                and not w_clean.endswith("thing")
                and len(w_clean) >= 5
                and len(seq) >= 3
                and _has_stem_vowel
                and seq[-2] in ("ɪ", "ə")
                and seq[-1] == "ŋ"
            ):
                add_s2(list(seq[:-1]) + ["n"], m_pen=0.55, rule="R35_ing_alveolar")
                if is_vowel_phone(seq[-3]):
                    add_s2(list(seq[:-2]) + ["n̩"], m_pen=0.60, rule="R35_ing_alveolar")
                    add_s2(list(seq[:-2]) + ["ə", "n"], m_pen=0.55, rule="R35_ing_alveolar")

        best_by_key: Dict[Tuple[Tuple[str, ...], Optional[str]], LatticeCandidate] = {}
        for cand in all_candidates:
            key = (tuple(cand.tokens), cand.consume_next_onset)
            if key not in best_by_key or cand.margin_penalty < best_by_key[key].margin_penalty:
                best_by_key[key] = cand
        return list(best_by_key.values())
