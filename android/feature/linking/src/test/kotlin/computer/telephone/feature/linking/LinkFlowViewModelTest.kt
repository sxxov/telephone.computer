package computer.telephone.feature.linking

import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import computer.telephone.core.client.CancelLinkRequest
import computer.telephone.core.client.CoreAPIException
import computer.telephone.core.client.FakeCoreAPI
import computer.telephone.core.client.LinkDisplay
import computer.telephone.core.client.LinkField
import computer.telephone.core.client.LinkFieldType
import computer.telephone.core.client.LinkFlowsResponse
import computer.telephone.core.client.LinkInput
import computer.telephone.core.client.LinkStep
import computer.telephone.core.client.LinkStepKind
import computer.telephone.core.client.Observed
import computer.telephone.core.client.StartLinkRequest
import computer.telephone.core.client.StartLinkResponse
import computer.telephone.core.client.SubmitLinkStepRequest
import computer.telephone.core.client.SubmitLinkStepResponse
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.asFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

// The link run over the generated fake: the steps it follows, what it submits, what a restart fills in, and that
// leaving a wait cancels the link and leaving an ended one does not.
@OptIn(ExperimentalCoroutinesApi::class)
class LinkFlowViewModelTest {
    private val phoneField = LinkField(id = "phone_number", type = LinkFieldType.PHONE_NUMBER, name = "Phone number")
    private val phoneStep = LinkStep(key = "phone#1", kind = LinkStepKind.UserInput(listOf(phoneField)))
    private val codeStep = LinkStep(key = "code#2", kind = LinkStepKind.DisplayAndWait(LinkDisplay.CODE, "K7Q2-9XMB"))
    private val completeStep = LinkStep(key = "complete#3", kind = LinkStepKind.Complete("account"))

    @Before
    fun runOnTheTestDispatcher() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After
    fun restoreMain() = Dispatchers.resetMain()

    @Test
    fun aLinkFollowsItsStepsToComplete() =
        runTest {
            val started = mutableListOf<StartLinkRequest>()
            val core = makeCore(phoneStep, codeStep, completeStep)
            core.onStartLink = { request ->
                started += request
                StartLinkResponse("link")
            }

            val model = LinkFlowViewModel(core, "whatsapp/phone", this)

            assertEquals(listOf(StartLinkRequest(flowKey = "whatsapp/phone")), started)
            assertEquals(LinkStage.Ended(LinkEnding.Complete), model.state.value.stage)
        }

    @Test
    fun aFailedLinkEndsWithTheConnectorsMessage() =
        runTest {
            val failed = LinkStep(key = "failed#2", kind = LinkStepKind.Failed("Timed out"))

            val model = LinkFlowViewModel(makeCore(phoneStep, failed), "whatsapp/phone", this)

            assertEquals(LinkStage.Ended(LinkEnding.Failed("Timed out")), model.state.value.stage)
        }

    @Test
    fun continueSendsTheNumberAfterItsDialCodeAndWaitsOnTheNetwork() =
        runTest {
            val submitted = mutableListOf<SubmitLinkStepRequest>()
            val core = makeCore(phoneStep)
            core.onSubmitLinkStep = { request ->
                submitted += request
                SubmitLinkStepResponse.Accepted
            }
            val model = LinkFlowViewModel(core, "whatsapp/phone", this)
            model.setValue(phoneField, "12-345 6789")

            model.submit()

            val sent = SubmitLinkStepRequest("link", "phone#1", listOf(LinkInput("phone_number", "+6012-345 6789")))
            assertEquals(listOf(sent), submitted)
            assertEquals(LinkStage.Asking(phoneStep), model.state.value.stage)
        }

    @Test
    fun aNumberInInternationalFormatSendsAsTyped() {
        val state = LinkFlowState(typed = mapOf("phone_number" to "+60 12-345 6789"))

        assertEquals("+60 12-345 6789", state.readValue(phoneField))
    }

    @Test
    fun aStatePrintsNoTypedValueNorDialCode() {
        val state = LinkFlowState(typed = mapOf("password" to "hunter2"), dialCodes = mapOf("phone_number" to "+44"))

        assertFalse(state.toString().contains("hunter2"))
        assertFalse(state.toString().contains("+44"))
    }

    @Test
    fun aFailedLinkPrintsNoConnectorMessage() {
        val state = LinkFlowState(stage = LinkStage.Ended(LinkEnding.Failed("no account for +60123456789")))

        assertFalse(state.toString().contains("+60123456789"))
    }

    @Test
    fun getANewCodeStartsAgainAndSendsWhatWasTyped() =
        runTest {
            val submitted = mutableListOf<SubmitLinkStepRequest>()
            val keys = ArrayDeque(listOf("link1", "link2"))
            val core = makeCore(phoneStep)
            core.onStartLink = { StartLinkResponse(keys.removeFirst()) }
            core.onSubmitLinkStep = { request ->
                submitted += request
                SubmitLinkStepResponse.Accepted
            }
            val model = LinkFlowViewModel(core, "whatsapp/phone", this)
            model.setValue(phoneField, "123456789")
            model.setDialCode(phoneField, "+65")

            model.restart(submit = true)

            assertEquals(listOf("link2"), submitted.map { it.linkKey })
            assertEquals(listOf(LinkInput("phone_number", "+65123456789")), submitted.single().inputs)
            assertEquals(LinkStage.Asking(phoneStep), model.state.value.stage)
        }

    @Test
    fun anEmptiedDialCodeSendsTheDefault() {
        val state = LinkFlowState(typed = mapOf("phone_number" to "123456789"), dialCodes = mapOf("phone_number" to ""))

        assertEquals("+60123456789", state.readValue(phoneField))
    }

    @Test
    fun aDialCodeTypedWithoutItsPlusSendsWithIt() {
        val state =
            LinkFlowState(typed = mapOf("phone_number" to "7700 900123"), dialCodes = mapOf("phone_number" to "44"))

        assertEquals("+447700 900123", state.readValue(phoneField))
    }

    @Test
    fun startAgainFillsInWhatWasTypedAndWaitsForContinue() =
        runTest {
            val submitted = mutableListOf<SubmitLinkStepRequest>()
            val core = makeCore(phoneStep)
            core.onSubmitLinkStep = { request ->
                submitted += request
                SubmitLinkStepResponse.Accepted
            }
            val model = LinkFlowViewModel(core, "whatsapp/phone", this)
            model.setValue(phoneField, "123456789")

            model.restart(submit = false)

            assertTrue(submitted.isEmpty())
            assertEquals("123456789", model.state.value.typed["phone_number"])
            assertEquals(LinkStage.Step(phoneStep), model.state.value.stage)
        }

    @Test
    fun leavingAWaitCancelsTheLink() =
        runTest {
            val canceled = mutableListOf<CancelLinkRequest>()
            val core = makeCore(codeStep)
            core.onCancelLink = { canceled += it }
            val store = ViewModelStore()
            val scope = this
            val factory = viewModelFactory { initializer { LinkFlowViewModel(core, "whatsapp/phone", scope) } }
            ViewModelProvider.create(store, factory)[LinkFlowViewModel::class]

            store.clear()
            advanceUntilIdle()

            assertEquals(listOf(CancelLinkRequest("link")), canceled)
        }

    @Test
    fun leavingAnEndedLinkCancelsNothing() =
        runTest {
            val canceled = mutableListOf<CancelLinkRequest>()
            val core = makeCore(completeStep)
            core.onCancelLink = { canceled += it }
            val store = ViewModelStore()
            val scope = this
            val factory = viewModelFactory { initializer { LinkFlowViewModel(core, "whatsapp/phone", scope) } }
            ViewModelProvider.create(store, factory)[LinkFlowViewModel::class]

            store.clear()
            advanceUntilIdle()

            assertTrue(canceled.isEmpty())
        }

    @Test
    fun aCoreThatStopsAnsweringEndsTheLinkWithTryAgain() =
        runTest {
            val core = makeCore()
            core.onStartLink = { throw CoreAPIException.Malformed("core.v1.StartLinkResponse") }

            val model = LinkFlowViewModel(core, "whatsapp/phone", this)

            assertEquals(LinkStage.Ended(LinkEnding.Unreachable), model.state.value.stage)
        }

    // A core whose link, named "link", shows these steps one after another, each as the stream's one row, then ends.
    private fun makeCore(vararg steps: LinkStep): FakeCoreAPI {
        val core = FakeCoreAPI()
        core.onLinkFlows = { LinkFlowsResponse(listOf(whatsAppFlow)) }
        core.onStartLink = { StartLinkResponse("link") }
        core.onObserveLink = { steps.map { Observed.Snapshot(listOf(it)) }.asFlow() }
        return core
    }
}
