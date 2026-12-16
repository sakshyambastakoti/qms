#include "isolated_ap.h"
#include "../system/device_manager.h"
#include <WiFi.h>
#include <esp_netif.h>
#include <esp_wifi.h>

IsolatedAp* IsolatedAp::instance_ = nullptr;

void IsolatedAp::onWifiEvent(WiFiEvent_t event, WiFiEventInfo_t info) {
    if (!instance_) return;
    if (event == ARDUINO_EVENT_WIFI_AP_STACONNECTED) {
        instance_->handleStaConnected(info.wifi_ap_staconnected);
    } else if (event == ARDUINO_EVENT_WIFI_AP_STADISCONNECTED) {
        instance_->handleStaDisconnected(info.wifi_ap_stadisconnected);
    }
}

void IsolatedAp::handleStaConnected(const wifi_event_ap_staconnected_t& info) {
    if (!settings_) return;

    String macStr = DeviceManager::formatMac(info.mac);
    if (settings_->macAllowlistEnabled && !pairingOpen_) {
        if (memcmp(info.mac, settings_->allowedMac, 6) != 0) {
            Serial.printf("[AP] Deauth unauthorized MAC: %s (aid=%u)\n", macStr.c_str(), info.aid);
            esp_wifi_deauth_sta(info.aid);
            return;
        }
    }

    memcpy(connectedMac_, info.mac, 6);
    clientConnected_ = true;
    Serial.printf("[AP] Authorized client connected: %s (aid=%u)\n", macStr.c_str(), info.aid);
}

void IsolatedAp::handleStaDisconnected(const wifi_event_ap_stadisconnected_t& info) {
    if (memcmp(info.mac, connectedMac_, 6) == 0) {
        clientConnected_ = false;
        memset(connectedMac_, 0, sizeof(connectedMac_));
    }
    Serial.printf("[AP] Client disconnected: %s\n", DeviceManager::formatMac(info.mac).c_str());
}

String IsolatedAp::getConnectedMac() const {
    if (!clientConnected_) return "";
    return DeviceManager::formatMac(connectedMac_);
}

void IsolatedAp::begin(DeviceSettings* settings) {
    instance_ = this;
    settings_ = settings;

    WiFi.persistent(false);
    WiFi.onEvent(onWifiEvent, ARDUINO_EVENT_WIFI_AP_STACONNECTED);
    WiFi.onEvent(onWifiEvent, ARDUINO_EVENT_WIFI_AP_STADISCONNECTED);

    IPAddress apIP(192, 168, 147, 1);
    IPAddress subnet(255, 255, 255, 0);

    WiFi.mode(WIFI_AP);
    WiFi.softAPConfig(apIP, apIP, subnet);
    WiFi.softAP(
        settings_->apSsid.c_str(),
        settings_->apPass.c_str(),
        settings_->apChannel,
        false,               // Visible SSID (best Windows auto-reconnect)
        DEFAULT_AP_MAX_CONN  // max_connection = 1
    );
    WiFi.setSleep(false);

    // Suppress DHCP Option 3 (default gateway) as defense-in-depth
    esp_netif_t* apNetif = esp_netif_get_handle_from_ifkey("WIFI_AP_DEF");
    if (apNetif != nullptr) {
        uint8_t offerRouter = 0;
        esp_netif_dhcps_stop(apNetif);
        esp_netif_dhcps_option(
            apNetif,
            ESP_NETIF_OP_SET,
            ESP_NETIF_ROUTER_SOLICITATION_ADDRESS,
            &offerRouter,
            sizeof(offerRouter)
        );
        esp_netif_dhcps_start(apNetif);
    }

    Serial.printf("[AP] Isolated SoftAP up: SSID=%s IP=192.168.147.1 Ch=%u MaxConn=%u MACLock=%s\n",
                  settings_->apSsid.c_str(),
                  settings_->apChannel,
                  DEFAULT_AP_MAX_CONN,
                  settings_->macAllowlistEnabled ? DeviceManager::formatMac(settings_->allowedMac).c_str() : "PAIR_OPEN");
}
