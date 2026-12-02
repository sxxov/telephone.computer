package computer.telephone.core.binding

import computer.telephone.core.api.Core
import computer.telephone.core.api.Sink
import computer.telephone.core.client.CoreTransport
import computer.telephone.core.client.PlatformHost
import computer.telephone.core.client.answer
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.channels.trySendBlocking
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

// GoCoreTransport is the app's CoreTransport: it carries each call into the Go core that core.aar binds (core/api).
// The app creates one at process start, in Application.onCreate, and gives it to CoreAPIClient. host answers the
// core's platform host calls; the core calls it from its own threads, and it may block.
class GoCoreTransport(
    host: PlatformHost,
) : CoreTransport {
    private val core =
        Core(
            computer.telephone.core.api.PlatformHost { method, request ->
                host.answer(method.orEmpty(), request ?: ByteArray(0))
            },
        )

    // A cancelled caller stops waiting, and the command still runs to its end in the core.
    override suspend fun call(
        method: String,
        request: ByteArray,
    ): ByteArray =
        suspendCancellableCoroutine { continuation ->
            core.call(
                method,
                request,
                object : Sink {
                    // The core calls receive, then finish, from one goroutine, which may change OS threads between the
                    // two, so finish must see what receive wrote.
                    @Volatile private var answer = ByteArray(0)

                    override fun receive(answer: ByteArray?) {
                        this.answer = answer ?: ByteArray(0)
                    }

                    override fun finish(err: Exception?) {
                        if (err != null) continuation.resumeWithException(err) else continuation.resume(answer)
                    }
                },
            )
        }

    // A full buffer blocks the core's next answer until the collector catches up, so no answer is dropped.
    override fun subscribe(
        method: String,
        request: ByteArray,
    ): Flow<ByteArray> =
        callbackFlow {
            val subscription =
                core.subscribe(
                    method,
                    request,
                    object : Sink {
                        override fun receive(answer: ByteArray?) {
                            trySendBlocking(answer ?: ByteArray(0))
                        }

                        override fun finish(err: Exception?) {
                            close(err)
                        }
                    },
                )
            awaitClose { subscription.cancel() }
        }
}
