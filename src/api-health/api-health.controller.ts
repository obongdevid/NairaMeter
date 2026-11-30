import { Controller, Get } from '@nestjs/common';
import { Public } from 'src/auth/public.decorator';

@Controller('api-health')
export class ApiHealthController {
    @Public()
    @Get()
    live(): {success:boolean, data: string} {
        return {
            "success": true,
            "data": "Server is Up"
        }
    }
}
