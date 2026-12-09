package computer.telephone.app

import computer.telephone.core.client.FakeCoreAPI
import computer.telephone.core.client.Observed
import computer.telephone.core.client.RowChange
import computer.telephone.core.client.SessionRow
import computer.telephone.core.client.SessionState
import computer.telephone.core.client.SignInProvider
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.test.runTest
import org.junit.jupiter.api.Test
import kotlin.test.assertEquals

class SessionRootTest {
    private val signedOut = SessionRow(key = "session", state = SessionState.SignedOut)
    private val signedIn = SessionRow(key = "session", state = SessionState.SignedIn(SignInProvider.GOOGLE))

    @Test
    fun theSessionIsReadFromASnapshotAndFollowsEachChange() =
        runTest {
            val core = FakeCoreAPI()
            core.onObserveSession = {
                flowOf(
                    Observed.Snapshot(listOf(signedOut)),
                    Observed.Changes(listOf(signedIn), listOf(RowChange.Update(row = 0))),
                    Observed.Changes(listOf(signedOut), listOf(RowChange.Update(row = 0))),
                )
            }
            assertEquals(
                listOf(SessionState.SignedOut, SessionState.SignedIn(SignInProvider.GOOGLE), SessionState.SignedOut),
                observeSessionState(core).toList(),
            )
        }
}
