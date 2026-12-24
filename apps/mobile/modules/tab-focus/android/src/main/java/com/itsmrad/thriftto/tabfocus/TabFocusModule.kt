package com.itsmrad.thriftto.tabfocus

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class TabFocusModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("TabFocus")

    View(TabFocusView::class) {
      Prop("behind") { view: TabFocusView, behind: Boolean ->
        view.setBehind(behind)
      }
    }
  }
}
