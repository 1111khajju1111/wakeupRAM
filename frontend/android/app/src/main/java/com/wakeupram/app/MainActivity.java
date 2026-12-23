package com.wakeupram.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Plugins that live in this app, not in npm packages. Capacitor needs
        // them registered before super.onCreate builds the bridge.
        registerPlugin(CallRecorderNativePlugin.class);
        registerPlugin(VoiceNativePlugin.class);
        registerPlugin(WidgetBridgePlugin.class);
        registerPlugin(HeyRamPlugin.class);
        registerPlugin(PhoneActionsPlugin.class);
        registerPlugin(SecureStorePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
