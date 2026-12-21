#!/usr/bin/env bash
set -e
mkdir -p src include
cat > platformio.ini <<"J"
[env:esp32dev]
platform = espressif32
board = esp32dev
framework = arduino
monitor_speed = 115200
J
cat > src/main.cpp <<"J"
#include <Arduino.h>

const int BUTTON_PIN = 0;   // BOOT button, active LOW
const int LED_PIN = 2;
unsigned long lastSend = 0;
bool running = true;

float readSensor() { return analogRead(34) * 3.3f / 4095.0f; }

void setup() {
  Serial.begin(115200);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  pinMode(LED_PIN, OUTPUT);
}

void loop() {
  if (digitalRead(BUTTON_PIN) == LOW) {
    running = !running;
    digitalWrite(LED_PIN, running ? HIGH : LOW);
  }
  if (running && millis() > lastSend + 5000) {
    Serial.printf("v=%.3f\n", readSensor());
    lastSend = millis();
  }
  delay(2000); // let the sensor settle
}
J
git init -q && git add -A && git -c user.email=e@x -c user.name=e commit -qm init
