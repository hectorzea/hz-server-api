import { Controller, Get, Res, UseGuards } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import { Response } from "express";
import { MonitoringService } from "./monitoring.service";
import { MetricsGuard } from "./metrics.guard";

@ApiExcludeController()
@UseGuards(MetricsGuard)
@Controller()
export class MonitoringController {
  constructor(private readonly monitoringService: MonitoringService) {}

  @Get("/metrics")
  async getMetrics(@Res() res: Response): Promise<void> {
    res.set("Content-Type", this.monitoringService.register.contentType);
    res.end(await this.monitoringService.getMetrics());
  }
}
