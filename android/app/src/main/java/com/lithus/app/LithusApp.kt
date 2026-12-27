package com.lithus.app

import android.app.Application

class LithusApp : Application() {
    override fun onCreate() {
        super.onCreate()
        LithusInbox(this).start()
    }
}
