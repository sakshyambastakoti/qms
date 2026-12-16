#!/usr/bin/env bash
# Phase 1 Linux equivalent: bind isolated ESP-LINK Wi-Fi interface without default gateway/DNS
set -euo pipefail

SSID="${1:-TOK-DISPLAY-01}"
PASS="${2:-QmsDisplay#2026!Secure}"
IFNAME="${3:-wlan1}"

nmcli device wifi connect "$SSID" password "$PASS" ifname "$IFNAME"
nmcli connection modify "$SSID" \
  connection.interface-name "$IFNAME" \
  connection.autoconnect yes \
  ipv4.method manual \
  ipv4.addresses 192.168.147.2/24 \
  ipv4.never-default yes \
  ipv4.ignore-auto-dns yes \
  ipv6.method disabled

nmcli connection up "$SSID"
ip route show
