package com.oney.WebRTCModule

/**
 * Runs on the library's own thread, which also releases tracks. A sink removed on any other thread
 * could be freed twice. ThreadUtils is only visible inside this package.
 */
internal fun onTrackThread(work: () -> Unit) = ThreadUtils.runOnExecutor { work() }
