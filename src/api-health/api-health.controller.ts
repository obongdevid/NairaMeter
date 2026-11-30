import { Controller, Get } from '@nestjs/common';

@Controller('api-health')
export class ApiHealthController {
    @Get()
    live(): string{
        return "server active"
    }
}
