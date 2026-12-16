package computer.telephone.feature.linking

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import computer.telephone.core.client.CancelLinkRequest
import computer.telephone.core.client.CoreAPI
import computer.telephone.core.client.LinkField
import computer.telephone.core.client.LinkFieldType
import computer.telephone.core.client.LinkFlow
import computer.telephone.core.client.LinkInput
import computer.telephone.core.client.LinkStep
import computer.telephone.core.client.LinkStepKind
import computer.telephone.core.client.ObserveLinkRequest
import computer.telephone.core.client.StartLinkRequest
import computer.telephone.core.client.SubmitLinkStepRequest
import computer.telephone.core.client.SubmitLinkStepResponse
import computer.telephone.core.client.foldRows
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

// LinkStage is where a link stands.
sealed interface LinkStage {
    // StartLink is on its way, and no step has come.
    data object Starting : LinkStage

    // A step waits on the person or on the network.
    data class Step(
        val row: LinkStep,
    ) : LinkStage

    // The person answered this step, and the network has not yet given the next.
    data class Asking(
        val row: LinkStep,
    ) : LinkStage

    // The link is over.
    data class Ended(
        val ending: LinkEnding,
    ) : LinkStage
}

// LinkEnding is how a link ended.
sealed interface LinkEnding {
    // The account is linked.
    data object Complete : LinkEnding

    // The network or its connector gave up, with its message.
    data class Failed(
        val message: String,
    ) : LinkEnding {
        // The connector's message can name the account, so it prints as the core's own Failed does.
        override fun toString(): String = "Failed(message=[redacted])"
    }

    // The core ended the link with no last step: another start of the same flow took its place.
    data object Stopped : LinkEnding

    // The core did not answer.
    data object Unreachable : LinkEnding
}

// LinkFlowState is one link as the screen draws it: its stage, the flow's network and words once LinkFlows answers,
// and what the person typed, by field id, with each phone field's dial code. What was typed stays in memory only, so a
// link started again fills in the same fields; it reaches the core only in a submission.
data class LinkFlowState(
    val stage: LinkStage = LinkStage.Starting,
    val flow: LinkFlow? = null,
    val typed: Map<String, String> = emptyMap(),
    val dialCodes: Map<String, String> = emptyMap(),
) {
    // The network's name, as its connector gives it, or empty until LinkFlows has answered.
    val network: String get() = flow?.networkName.orEmpty()

    // The value a field sends. A phone number in international format goes as typed, and any other after its dial
    // code, the default once the code is emptied, with the "+" the core requires if the person left it out. The core
    // cleans and checks the number and puts what is wrong on the field, so nothing here drops a character typed.
    fun readValue(field: LinkField): String {
        val value = typed[field.id].orEmpty()
        if (field.type != LinkFieldType.PHONE_NUMBER || value.startsWith("+")) return value
        val code = readDialCode(field).ifEmpty { DEFAULT_DIAL_CODE }
        return (if (code.startsWith("+")) code else "+$code") + value
    }

    // A phone field's dial code, Malaysia's until the person changes it (CN-1).
    fun readDialCode(field: LinkField): String = dialCodes[field.id] ?: DEFAULT_DIAL_CODE

    // What was typed holds passwords and codes, which the core's types mark secret, and a dial code is part of a
    // number, so a printed state names the fields that hold a value, never what they hold, as LinkInput prints.
    override fun toString(): String =
        "LinkFlowState(stage=$stage, flow=$flow, typed=${typed.keys}, dialCodes=${dialCodes.keys})"
}

// LinkFlowViewModel runs one link on a network's flow, as the core's link steps lead it (RFC 5.3): it starts the link
// once it is made, follows its one row from the first step to Complete or Failed, answers each step the person fills
// in, and cancels the link when its entry leaves the stack before the link ended. The cancel outlives this model, so
// it runs in the scope its owner gives, which lives as long as the stack.
class LinkFlowViewModel(
    private val core: CoreAPI,
    private val flowKey: String,
    private val outliving: CoroutineScope,
) : ViewModel() {
    private val current = MutableStateFlow(LinkFlowState())
    private var run: Job? = null
    private var linkKey: String? = null

    // Set by a restart that answers the first step itself once what was typed fills every field it needs.
    private var submitsWhenFilled = false

    val state: StateFlow<LinkFlowState> = current.asStateFlow()

    init {
        start()
    }

    fun setValue(
        field: LinkField,
        value: String,
    ) = current.update { it.copy(typed = it.typed + (field.id to value)) }

    fun setDialCode(
        field: LinkField,
        code: String,
    ) = current.update { it.copy(dialCodes = it.dialCodes + (field.id to code)) }

    // submit answers the step on screen with what was typed. The core's next row moves the screen on; until it comes,
    // the screen says it is asking the network.
    fun submit() {
        viewModelScope.launch { submitNow() }
    }

    // restart starts the link again, filling in what was typed. With submit set, the first step is answered as soon as
    // that fills it, so "Get a new code" shows a new code with no second tap.
    fun restart(submit: Boolean) {
        submitsWhenFilled = submit
        linkKey = null
        current.update { it.copy(stage = LinkStage.Starting) }
        start()
    }

    override fun onCleared() {
        val key = linkKey ?: return
        if (current.value.stage is LinkStage.Ended) return
        outliving.launch {
            try {
                core.cancelLink(CancelLinkRequest(linkKey = key))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (expected: Exception) {
                // A core that does not answer has no link left to cancel.
            }
        }
    }

    private fun start() {
        run?.cancel()
        run = viewModelScope.launch { follow() }
    }

    private suspend fun follow() {
        try {
            if (current.value.flow == null) {
                val flow = core.linkFlows().flows.firstOrNull { it.key == flowKey }
                current.update { it.copy(flow = flow) }
            }
            val started = core.startLink(StartLinkRequest(flowKey = flowKey))
            linkKey = started.linkKey
            core.observeLink(ObserveLinkRequest(linkKey = started.linkKey)).foldRows().collect { rows ->
                val row = rows.firstOrNull()
                if (row == null) setStage(LinkStage.Ended(LinkEnding.Stopped)) else show(row)
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (expected: Exception) {
            // The binding throws the core's error as a plain Exception, so a failed call has no narrower type.
            setStage(LinkStage.Ended(LinkEnding.Unreachable))
        }
    }

    private suspend fun show(row: LinkStep) {
        when (val kind = row.kind) {
            is LinkStepKind.Complete -> {
                setStage(LinkStage.Ended(LinkEnding.Complete))
            }

            is LinkStepKind.Failed -> {
                setStage(LinkStage.Ended(LinkEnding.Failed(kind.message)))
            }

            is LinkStepKind.UserInput -> {
                setStage(LinkStage.Step(row))
                val typed = current.value.typed
                if (submitsWhenFilled && kind.fields.all { it.optional || !typed[it.id].isNullOrEmpty() }) {
                    submitsWhenFilled = false
                    submitNow()
                }
            }

            is LinkStepKind.DisplayAndWait, is LinkStepKind.Cookies -> {
                setStage(LinkStage.Step(row))
            }
        }
    }

    private suspend fun submitNow() {
        val now = current.value
        val row = (now.stage as? LinkStage.Step)?.row
        val input = row?.kind as? LinkStepKind.UserInput
        val key = linkKey
        if (row == null || input == null || key == null) return
        setStage(LinkStage.Asking(row))
        val inputs = input.fields.map { LinkInput(id = it.id, value = now.readValue(it)) }
        try {
            when (core.submitLinkStep(SubmitLinkStepRequest(linkKey = key, stepKey = row.key, inputs = inputs))) {
                // Either way the link's row says what comes next: the next step, this one with its error, or the end.
                SubmitLinkStepResponse.Accepted, is SubmitLinkStepResponse.Refused -> Unit
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (expected: Exception) {
            setStage(LinkStage.Ended(LinkEnding.Unreachable))
        }
    }

    private fun setStage(stage: LinkStage) = current.update { it.copy(stage = stage) }
}

// The dial code a phone field starts with: Malaysia's (CN-1).
private const val DEFAULT_DIAL_CODE = "+60"
