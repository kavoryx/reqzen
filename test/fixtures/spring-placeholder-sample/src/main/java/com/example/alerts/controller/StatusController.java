package com.example.alerts.controller;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

// A ";" inside a string (the media type) and an array of paths used to hide the class annotations as well.
@RestController
@RequestMapping(value = {"/status", "/health"}, produces = "application/json;charset=UTF-8")
public class StatusController {

  @GetMapping("/ping")
  public String ping() { return "pong"; }
}
