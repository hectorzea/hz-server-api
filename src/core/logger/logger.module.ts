import { Global, Module, OnModuleInit } from "@nestjs/common";
import { HzServerApiLogger } from "src/core/logger/logger.service";
import { attachRequestIdToAxios } from "./request-context";

@Global()
@Module({
  providers: [HzServerApiLogger],
  exports: [HzServerApiLogger]
})
export class LoggerModule implements OnModuleInit {
  onModuleInit() {
    attachRequestIdToAxios();
  }
}
