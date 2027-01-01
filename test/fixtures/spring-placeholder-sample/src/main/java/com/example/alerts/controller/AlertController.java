package com.example.alerts.controller;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

// The class path holds a ${...} setting, which used to hide the class annotations and so the whole controller.
@RestController
@RequestMapping("/alerts-service/${version}/alerts/")
public class AlertController {

  @GetMapping("/{alertId}")
  public String get(@PathVariable("alertId") String alertId) { return alertId; }

  @PostMapping("/process")
  public String process(@RequestParam("from") long from) { return "ok"; }
}
