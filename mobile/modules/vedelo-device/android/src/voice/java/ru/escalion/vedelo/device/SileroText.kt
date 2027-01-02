package ru.escalion.vedelo.device

// Alphabet, speaker IDs and intonation classes belong to the Echo ru55.pt export.
internal object SileroText {
    private val boundary = Regex("""(?<=[.!?…]) +""")
    private val digits = "ноль один два три четыре пять шесть семь восемь девять".split(' ')

    fun voiceId(voice: String): Long = when (voice) {
        "aidar" -> 0L
        "baya" -> 1L
        "kseniya" -> 2L
        "eugene" -> 3L
        "xenia" -> 4L
        else -> throw IllegalArgumentException("Неизвестный голос Silero")
    }

    fun parts(text: String): Sequence<String> = sequence {
        for (line in text.lineSequence()) {
            for (sentence in normalize(line).split(boundary)) {
                var start = 0
                while (start < sentence.length) {
                    var end = minOf(start + 180, sentence.length)
                    if (end < sentence.length) {
                        val space = sentence.lastIndexOf(' ', end)
                        if (space > start) end = space
                        if (sentence[end - 1] == '+') end--
                    }
                    val part = sentence.substring(start, end).trim()
                    if (part.any { it in 'а'..'я' || it == 'ё' }) yield(part)
                    start = end
                    if (sentence.getOrNull(start) == ' ') start++
                }
            }
        }
    }

    fun ids(phrase: String) = LongArray(phrase.length) { SYMBOLS.indexOf(phrase[it]).toLong() }

    const val SYMBOLS = "_~|!+,-.:;?абвгдежзийклмнопрстуфхцчшщъыьэюяё–… "
    private val invalidStress = Regex("\\+(?![ауоыиэяюёе])")
    private val spaces = Regex(" +")
    private val words = Regex("[а-яё]+")
    private val tag = Regex("[, ](правда|верно|да|не так ли|не правда ли|разве не так|ведь так|ведь|а) *\\?$")
    private val fillers = "слышь скажите и слушай так скажи вот вообще пожалуйста типа а короче ну вобще".split(' ').toSet()
    private val wh = ("сколькими откуда скольких чьём чем какую чё каких каким которую каком чью сколько куда какова кто какой которого чьё чье которой который которые почему какие которое которому которых какая чему чьего кем которая чего чо каковы которым кому зачем скольким как чья чьими какими какому которыми чьим почём где насколько чём кого отчего каков что какого чей какое чьей ком котором когда чьи чьих каково чьем чьему").split(' ').toSet()

    private fun normalize(text: String): String = buildString {
        for (c in text.lowercase()) when {
            c in '0'..'9' -> append(' ').append(digits[c - '0']).append(' ')
            c == '—' -> append('–')
            c in "«»\"„“”*" -> Unit
            SYMBOLS.indexOf(c) >= 3 -> append(c)
            else -> append(' ')
        }
    }.replace(invalidStress, "").replace(spaces, " ").trim()

    fun sentenceType(text: String): Long {
        val tail = text.trimEnd('.', '!')
        if (!tail.endsWith('?')) return if (text.endsWith('!')) 5L else 0L
        if (tag.containsMatchIn(tail)) return 4L
        val tokens = words.findAll(tail.replace("+", "")).map { it.value }.toList()
        if (tokens.take(8).filterNot { it in fillers }.take(4).any { it in wh }) return 1L
        return if ("или" in tokens) 3L else 2L
    }
}
