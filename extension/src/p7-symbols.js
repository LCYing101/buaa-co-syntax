'use strict';

// Verified against the P7 pipelined_CPU source. Match the surrounding interface
// before using a course-specific description for a general Verilog identifier.
var constants = {
    Mfc0: '从 CP0 的 rd 寄存器读出数据，写回通用寄存器 rt。',
    Mtc0: '将通用寄存器 rt 的值写入 CP0 的 rd 寄存器。',
    Eret: '从异常处理返回到 EPC，并清除 SR.EXL。没有延迟槽。',
    Syscall: '触发系统调用异常。该指令的异常码为 8。',
    Unknown: '译码器未识别的指令，触发保留指令异常 RI。',
    WB_CP0: '写回数据选择 CP0 在 M 级读出的结果。',
    PCM_ERET: '下一条取指地址选择 EPC，并跳过延迟槽。',
    EXC_NONE: '流水线内部的无同步异常标记。它与中断的 Cause 编码均为 0，中断请求由 CP0 单独判定。',
    EXC_INT: '硬件中断的 Cause.ExcCode 编码 0，由 CP0 在接受中断时写入。',
    EXC_ADEL: '取指或 load 的地址异常。包括非法取指、非法读地址、读地址不对齐或计算溢出。',
    EXC_ADES: 'store 的地址异常。包括非法写地址、写地址不对齐、计算溢出或写入只读的 Timer COUNT。',
    EXC_SYSCALL: '由 syscall 指令触发的系统调用异常。',
    EXC_RI: '保留指令异常，表示译码器不支持当前指令编码。',
    EXC_OV: '有符号算术溢出。用于 add、sub、addi 等指令。',
    CP0_SR: 'CP0 状态寄存器编号 12。包含中断屏蔽位 IM、异常级 EXL 和全局中断使能 IE。',
    CP0_CAUSE: 'CP0 原因寄存器编号 13。记录延迟槽标志 BD、待处理中断 IP 和异常码 ExcCode。',
    CP0_EPC: 'CP0 异常程序计数器编号 14。若受害指令处于延迟槽，保存其前一条分支或跳转的地址。',
    SR_WMASK: 'mtc0 写入 SR 时使用的掩码。保留 IM[15:10]、EXL[1] 和 IE[0]。',
    PC_EXC: '异常和中断处理程序入口地址 0x4180。',
    IM_BEGIN: '合法取指地址下界 0x3000。',
    IM_END: '最后一个合法的取指字地址 0x6ffc。',
    DM_END: '数据存储器的最后一个字节地址 0x2fff。',
    TC0_BEGIN: 'Timer0 的映射首地址 0x7f00。',
    TC0_END: 'Timer0 的映射末地址 0x7f0b。',
    TC1_BEGIN: 'Timer1 的映射首地址 0x7f10。',
    TC1_END: 'Timer1 的映射末地址 0x7f1b。',
    INT_BEGIN: '中断发生器的映射首地址 0x7f20。',
    INT_END: '中断发生器的映射末地址 0x7f23。'
};

var hwInt = '六位硬件中断输入。位 2 来自外部中断，位 1 和位 0 分别来自 Timer1 和 Timer0。';
var request = 'CP0 接受异常或中断时发出的请求。它优先于阻塞，使取指转到异常入口并冲刷流水线中的受害指令。';
var epc = '异常返回地址。受害指令在延迟槽时，CP0 记录的是前一条分支或跳转的地址。';
var eret = 'D 级正在译码 eret。该指令在 D 级读取 EPC。';
var overflow = 'E 级有符号加减溢出标志。控制器决定它应上报哪种异常。';
var modules = {
    mips: {
        ports: ['macroscopic_pc', 'm_int_byteen', 'interrupt'],
        meaning: '微系统顶层，连接流水线 CPU、系统桥和两个定时器，并汇总硬件中断请求。',
        symbols: {
            HWInt: hwInt,
            TC_Addr: '两个定时器共用的字地址，来自访存地址的 [31:2]。',
            m_int_byteen: '写入中断发生器的字节使能，由系统桥在命中其地址范围时转发。'
        }
    },
    CPU: {
        ports: ['HWInt', 'macroscopic_pc', 'm_inst_addr'],
        meaning: '五级流水线主体。在 M 级检查访存异常并由 CP0 接受异常或中断。同一指令保留最早检出的异常。',
        symbols: {
            HWInt: hwInt, Req: request, EPC: epc, D_Eret: eret, E_Ov: overflow,
            macroscopic_pc: '微系统对外报告的宏观 PC，取 M 级指令的 PC。',
            F_AdEL: 'F 级取指地址未字对齐或超出指令存储器范围。该指令按空操作进入流水线。',
            F_ExcCode: 'F 级产生的取指异常码，随指令传递给 D 级。',
            F_BD: 'F 级指令处于 D 级分支或跳转的延迟槽。eret 无延迟槽。',
            D_BD: 'D 级保存的延迟槽标志，随指令向后传递。',
            D_ExcCode_F: 'F 级异常码在 F/D 流水寄存器中的值。',
            D_ExcCode_Dec: 'D 级译码产生的异常码，来自 syscall 或非法指令编码。',
            D_ExcCode: 'D 级合并后的异常码。F 级取指异常优先于本级译码异常。',
            D_Flush: 'eret 离开 D 级时冲刷 F/D，空泡记录接下来要执行的 PC。',
            E_BD: 'E 级延迟槽标志。阻塞插入空泡时保留来自 D 级的 PC 和 BD。',
            E_ExcCode_D: 'D 级合并后的异常码在 D/E 流水寄存器中的值。',
            E_OvExc: 'ALU 溢出时按当前指令选出的异常码。算术指令可报告 Ov，访存地址计算可报告 AdEL 或 AdES。',
            E_ExcCode: 'E 级合并后的异常码。继承的异常优先于本级溢出。',
            E_CP0Write: 'E 级是 mtc0，供 Hazard 判断后续 eret 是否需要等待 EPC 写入。',
            M_BD: 'M 级的延迟槽标志。CP0 用它设置 Cause.BD 并计算 EPC。',
            M_ExcCode_E: 'E 级异常码在 E/M 流水寄存器中的值。',
            M_MemExc: 'MemCheck 在 M 级发现的访存异常码。',
            M_ExcCode: '交给 CP0 的同步异常码。继承的异常优先于本级访存异常。',
            M_CP0Data: '在 M 级从 CP0 读出、供 mfc0 写回的数据。',
            M_CP0Write: 'M 级的 mtc0 写使能。CP0 接受异常或中断的当拍会抑制该写入。',
            M_EXLClr: 'M 级的 eret 清除 EXL 请求。CP0 接受异常或中断的当拍优先进入异常处理。',
            M_MemRead: 'M 级为 load，供 MemCheck 判断是否上报 AdEL。'
        }
    },
    CP0: {
        ports: ['CP0Add', 'ExcCodeIn', 'EPCOut', 'HWInt'],
        meaning: 'M 级的系统控制协处理器，维护 SR、Cause、EPC。中断优先于同步异常，EXL 置位时屏蔽新的请求。',
        symbols: {
            Req: request, EPC: epc, EPCOut: epc, HWInt: hwInt,
            SR: '状态寄存器，保存中断屏蔽位 IM、异常级 EXL 和全局中断使能 IE。',
            Cause: '原因寄存器，记录延迟槽标志 BD、待处理中断 IP 和异常码 ExcCode。',
            VPC: '送入 CP0 的受害指令地址，即 M 级的 PC。',
            BDIn: '受害指令的延迟槽标志，用于计算 EPC。',
            ExcCodeIn: '从流水线传到 M 级并交给 CP0 的同步异常码。',
            EXLClr: 'eret 发出的清除异常级 SR.EXL 请求。',
            SR_IM: 'SR 的中断屏蔽位 [15:10]，按位选择允许响应的硬件中断。',
            SR_EXL: 'SR 的异常级标志 [1]。进入异常处理时置位，eret 时清零。',
            SR_IE: 'SR 的全局硬件中断使能位 [0]。',
            IntReq: '硬件中断请求。IE 开启、EXL 清零且至少一个允许的中断有效时置位。',
            ExcReq: '同步异常请求。EXL 清零且输入异常码有效时置位。'
        }
    },
    MemCheck: {
        ports: ['M_Addr', 'M_MemWidth', 'M_MemExc'],
        meaning: 'M 级访存异常检查，校验地址范围、数据对齐、定时器访问宽度和 COUNT 的写权限。',
        symbols: {
            M_MemExc: 'load 出错报告 AdEL，store 出错报告 AdES。有效访存无异常时返回 EXC_NONE。',
            TCWidth: '访问定时器时使用了字节或半字操作。定时器只接受字访问。',
            TCCount: '地址命中定时器的 COUNT 寄存器，偏移为 8。写入 COUNT 会触发 AdES。'
        }
    },
    Bridge: {
        ports: ['CPU_ByteEn', 'm_int_byteen', 'TC0_WE', 'TC1_WE'],
        meaning: '按访存地址连接数据存储器、两个定时器和中断发生器，分发写使能并选择读回数据。',
        symbols: {
            CPU_ByteEn: 'CPU 送出的四位写字节使能，受害指令的使能在 CPU 内清零。',
            TC_Addr: '送给两个定时器的字地址，由 CPU 字节地址去掉最低两位得到。',
            m_int_byteen: '地址命中中断发生器时转发 CPU 的字节使能。'
        }
    },
    TC: {
        ports: ['Addr', 'Din', 'Dout', 'IRQ'],
        meaning: '存储器映射的定时器。控制、初值和计数寄存器分别位于偏移 0、4、8。计数到期时可请求中断。',
        symbols: {
            mem: '保存定时器的三个寄存器，依次为控制寄存器 CTRL、初值 PRESET 和计数值 COUNT。',
            _IRQ: '计数到期后的内部状态。CTRL[3] 允许输出时才驱动 IRQ。'
        }
    },
    Hazard: {
        ports: ['D_Eret', 'E_CP0Write', 'M_CP0Write', 'Req'],
        symbols: {
            Req: request, D_Eret: eret,
            EretStall: 'D 级 eret 读取 EPC 时，若 E 或 M 级有尚未写入 EPC 的 mtc0，则暂停流水线。'
        }
    },
    NPC: {
        ports: ['D_PCMode', 'EPC', 'Req'],
        symbols: { EPC: epc, Req: request }
    },
    ALU: {
        ports: ['E_ALUOp', 'E_ALUData', 'E_Ov'],
        symbols: { E_Ov: overflow }
    },
    ctrl: {
        ports: ['MemRead', 'CP0Write', 'EXLClr', 'ExcCode', 'OvExc'],
        symbols: {
            CP0Write: 'mtc0 的 CP0 写控制信号。E 级用于冒险判断，M 级用于实际写入。',
            EXLClr: 'eret 在 M 级清除 CP0 状态寄存器的 EXL 位。',
            ExcCode: 'D 级译码异常码。syscall 报告系统调用异常，非法编码报告 RI。',
            OvExc: 'ALU 溢出时按指令选择的异常码。访存地址计算溢出会报告 AdEL 或 AdES。'
        }
    }
};

function own(table, name) {
    return Object.prototype.hasOwnProperty.call(table, name) ? table[name] : undefined;
}

function matchingModule(module) {
    var entry = module && own(modules, module.name);
    if (entry && entry.ports.every(function (name) {
        return module.ports.some(function (port) { return port.name===name; });
    })) {
        return entry;
    }
}

exports.module = function (module) {
    var entry = matchingModule(module);
    return entry && entry.meaning;
};

exports.symbol = function (module, symbol, visible) {
    if (symbol.kind==='parameter' || symbol.kind==='localparam') {
        var hint = own(constants, symbol.name);
        if (hint && ['EXC_ADEL', 'CP0_EPC', 'PCM_ERET'].every(function (name) {
            return visible.some(function (item) { return item.name===name && /^(?:parameter|localparam)$/.test(item.kind); });
        })) { return hint; }
    }
    var entry = matchingModule(module);
    return entry && own(entry.symbols, symbol.name);
};
