package com.itsmrad.thriftto.tabfocus

import android.content.Context
import android.view.View
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import java.lang.ref.WeakReference

/**
 * Holds one tab. Behind another tab nothing in it takes the focus, so Tab, the arrow keys and Enter don't reach it.
 * It stays visible to Android and in the window, so its web pages go on.
 */
class TabFocusView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val usual = descendantFocusability
  private var behind = false
  private var last: WeakReference<View>? = null

  // Noted as it happens: React Native takes a tab that moves out of the window, and with it the focus, before it says
  // that the tab is behind.
  override fun requestChildFocus(child: View, focused: View?) {
    super.requestChildFocus(child, focused)
    if (!behind && focused != null) last = WeakReference(focused)
  }

  fun setBehind(next: Boolean) {
    if (next == behind) return
    behind = next
    if (next) {
      // First the block: Android looks for another view to focus as soon as one gives it up.
      descendantFocusability = FOCUS_BLOCK_DESCENDANTS
      findFocus()?.clearFocus()
      return
    }
    descendantFocusability = usual
    // After React Native has put every tab in its place. After a touch the user has no use for it, and a text field
    // or a page could open the keyboard.
    post {
      val view = last?.get()
      if (!behind && !isInTouchMode && view?.isAttachedToWindow == true) view.requestFocus()
    }
  }
}
