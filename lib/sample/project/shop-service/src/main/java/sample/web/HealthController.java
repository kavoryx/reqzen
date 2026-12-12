package sample.web;

@RestController
public class HealthController {
  /** Reports that the sample service is running. */
  @GetMapping("/health")
  public HealthDto health() { return null; }
}
